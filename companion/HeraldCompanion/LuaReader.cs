using System.Globalization;
using System.Text;

namespace HeraldCompanion;

/// <summary>A Lua table: list items (1, 2, 3...) and named fields.</summary>
public sealed class LuaTable
{
    public List<object?> Items { get; } = new();
    public Dictionary<string, object?> Fields { get; } = new();
}

/// <summary>
/// Reads the files the game writes for addons (SavedVariables): lines like
/// <c>HeraldDB = { ["entries"] = { { ["id"] = "...", }, }, }</c>.
/// Values become string, long, double, bool, null or <see cref="LuaTable"/>.
/// </summary>
public static class LuaReader
{
    public static Dictionary<string, object?> ReadAssignments(string text)
    {
        var p = new Parser(text);
        var result = new Dictionary<string, object?>();
        while (true)
        {
            p.SkipSpace();
            if (p.AtEnd) break;
            var name = p.ReadName();
            p.SkipSpace();
            p.Expect('=');
            result[name] = p.ReadValue();
        }
        return result;
    }

    private sealed class Parser(string text)
    {
        private int _pos;

        public bool AtEnd => _pos >= text.Length;
        private char Peek(int ahead = 0) => _pos + ahead < text.Length ? text[_pos + ahead] : '\0';

        private FormatException Error(string what) => new($"{what} at character {_pos}");

        public void SkipSpace()
        {
            while (!AtEnd)
            {
                var c = Peek();
                if (char.IsWhiteSpace(c))
                {
                    _pos++;
                }
                else if (c == '-' && Peek(1) == '-')
                {
                    _pos += 2;
                    if (Peek() == '[' && (Peek(1) == '[' || Peek(1) == '='))
                    {
                        var level = LongBracketLevel();
                        if (level >= 0)
                        {
                            ReadLongBracket(level);
                            continue;
                        }
                    }
                    while (!AtEnd && Peek() != '\n') _pos++;
                }
                else
                {
                    break;
                }
            }
        }

        public void Expect(char c)
        {
            SkipSpace();
            if (Peek() != c) throw Error($"Expected '{c}'");
            _pos++;
        }

        public string ReadName()
        {
            var start = _pos;
            while (!AtEnd && (char.IsLetterOrDigit(Peek()) || Peek() == '_')) _pos++;
            if (_pos == start) throw Error("Expected a name");
            return text[start.._pos];
        }

        public object? ReadValue()
        {
            SkipSpace();
            var c = Peek();
            if (c == '{') return ReadTable();
            if (c == '"' || c == '\'') return ReadString();
            if (c == '[' && (Peek(1) == '[' || Peek(1) == '='))
            {
                var level = LongBracketLevel();
                if (level >= 0) return ReadLongBracket(level);
            }
            if (c == '-' || c == '.' || char.IsDigit(c)) return ReadNumber();
            if (char.IsLetter(c) || c == '_')
            {
                var word = ReadName();
                return word switch
                {
                    "true" => true,
                    "false" => false,
                    "nil" => null,
                    "inf" => double.PositiveInfinity,
                    "nan" => double.NaN,
                    _ => throw Error($"Unexpected word '{word}'"),
                };
            }
            throw Error($"Unexpected character '{c}'");
        }

        private LuaTable ReadTable()
        {
            Expect('{');
            var table = new LuaTable();
            while (true)
            {
                SkipSpace();
                if (Peek() == '}')
                {
                    _pos++;
                    return table;
                }

                if (Peek() == '[' && Peek(1) != '[' && Peek(1) != '=')
                {
                    // [key] = value
                    _pos++;
                    var key = ReadValue();
                    Expect(']');
                    Expect('=');
                    var value = ReadValue();
                    if (key is long index && index >= 1 && index <= table.Items.Count + 1)
                    {
                        if (index == table.Items.Count + 1) table.Items.Add(value);
                        else table.Items[(int)index - 1] = value;
                    }
                    else
                    {
                        table.Fields[Convert.ToString(key, CultureInfo.InvariantCulture) ?? ""] = value;
                    }
                }
                else if ((char.IsLetter(Peek()) || Peek() == '_') && IsNameThenEquals())
                {
                    // name = value
                    var key = ReadName();
                    Expect('=');
                    table.Fields[key] = ReadValue();
                }
                else
                {
                    table.Items.Add(ReadValue());
                }

                SkipSpace();
                if (Peek() == ',' || Peek() == ';') _pos++;
                else if (Peek() != '}') throw Error("Expected ',' or '}'");
            }
        }

        private bool IsNameThenEquals()
        {
            var save = _pos;
            ReadName();
            SkipSpace();
            var isAssign = Peek() == '=' && Peek(1) != '=';
            _pos = save;
            return isAssign;
        }

        private object ReadNumber()
        {
            var start = _pos;
            if (Peek() == '-') _pos++;
            if (Peek() == '0' && (Peek(1) == 'x' || Peek(1) == 'X'))
            {
                _pos += 2;
                var hexStart = _pos;
                while (Uri.IsHexDigit(Peek())) _pos++;
                var hex = long.Parse(text[hexStart.._pos], NumberStyles.HexNumber, CultureInfo.InvariantCulture);
                return text[start] == '-' ? -hex : hex;
            }
            while (!AtEnd && (char.IsDigit(Peek()) || Peek() is '.' or 'e' or 'E'
                   || ((Peek() is '+' or '-') && (text[_pos - 1] is 'e' or 'E'))))
            {
                _pos++;
            }
            var s = text[start.._pos];
            if (long.TryParse(s, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var l)) return l;
            if (double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var d)) return d;
            throw Error($"Bad number '{s}'");
        }

        // Strings are collected as bytes so escapes like \226\128\148 decode as UTF-8 correctly.
        private string ReadString()
        {
            var quote = text[_pos++];
            var bytes = new List<byte>();
            Span<byte> buf = stackalloc byte[4];
            while (true)
            {
                if (AtEnd) throw Error("Unfinished string");
                var c = text[_pos++];
                if (c == quote) break;
                if (c != '\\')
                {
                    if (char.IsHighSurrogate(c) && !AtEnd)
                    {
                        var n = Encoding.UTF8.GetBytes(new[] { c, text[_pos++] }, buf);
                        for (var i = 0; i < n; i++) bytes.Add(buf[i]);
                    }
                    else
                    {
                        var n = Encoding.UTF8.GetBytes(new[] { c }, buf);
                        for (var i = 0; i < n; i++) bytes.Add(buf[i]);
                    }
                    continue;
                }

                var e = text[_pos++];
                switch (e)
                {
                    case 'n': bytes.Add((byte)'\n'); break;
                    case 't': bytes.Add((byte)'\t'); break;
                    case 'r': bytes.Add((byte)'\r'); break;
                    case 'a': bytes.Add(7); break;
                    case 'b': bytes.Add(8); break;
                    case 'f': bytes.Add(12); break;
                    case 'v': bytes.Add(11); break;
                    case '\\': bytes.Add((byte)'\\'); break;
                    case '"': bytes.Add((byte)'"'); break;
                    case '\'': bytes.Add((byte)'\''); break;
                    case '\n': bytes.Add((byte)'\n'); break;
                    case '\r':
                        bytes.Add((byte)'\n');
                        if (Peek() == '\n') _pos++;
                        break;
                    case 'x':
                        bytes.Add(byte.Parse(text.AsSpan(_pos, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture));
                        _pos += 2;
                        break;
                    case 'z':
                        while (!AtEnd && char.IsWhiteSpace(Peek())) _pos++;
                        break;
                    default:
                        if (char.IsDigit(e))
                        {
                            var value = e - '0';
                            for (var i = 0; i < 2 && char.IsDigit(Peek()); i++) value = value * 10 + (text[_pos++] - '0');
                            bytes.Add((byte)Math.Min(value, 255));
                        }
                        else
                        {
                            bytes.Add((byte)e);
                        }
                        break;
                }
            }
            return Encoding.UTF8.GetString(bytes.ToArray());
        }

        // [[...]], [==[...]==]: returns the level (number of '='), or -1 if this isn't one.
        private int LongBracketLevel()
        {
            var i = 1;
            while (Peek(i) == '=') i++;
            return Peek(i) == '[' ? i - 1 : -1;
        }

        private string ReadLongBracket(int level)
        {
            _pos += level + 2;
            if (Peek() == '\r') _pos++;
            if (Peek() == '\n') _pos++;
            var close = "]" + new string('=', level) + "]";
            var end = text.IndexOf(close, _pos, StringComparison.Ordinal);
            if (end < 0) throw Error("Unfinished long string");
            var s = text[_pos..end];
            _pos = end + close.Length;
            return s;
        }
    }
}
