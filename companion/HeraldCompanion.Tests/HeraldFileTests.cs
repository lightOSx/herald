using System.Text.Json;
using HeraldCompanion;

namespace HeraldCompanion.Tests;

[TestClass]
public sealed class HeraldFileTests
{
    // Copied from a real Herald.lua written by WoW Forever (2026-12-16).
    private const string RealFile = """

HeraldDB = {
["seq"] = 1,
["schema"] = 1,
["entries"] = {
{
["zone"] = "Tanaris",
["id"] = "Aldric-Stormheart-1797448562-1",
["t"] = 1797448562,
["quality"] = 2,
["char"] = "Aldric",
["itemID"] = 15244,
["count"] = 1,
["kind"] = "loot",
["link"] = "|cnIQ2:|Hitem:15244::::::::44:1486:::1:12720::::::|h[Razor Blade of the Owl]|h|r",
["level"] = 44,
["item"] = "Razor Blade of the Owl",
["realm"] = "Stormheart",
},
},
}
""";

    [TestMethod]
    public void ReadsTheRealFile()
    {
        var entries = HeraldFiles.ReadEntries(RealFile);
        Assert.HasCount(1, entries);
        var e = entries[0];
        Assert.AreEqual("Aldric-Stormheart-1797448562-1", e["id"]);
        Assert.AreEqual(1797448562L, e["t"]);
        Assert.AreEqual("loot", e["kind"]);
        Assert.AreEqual("Razor Blade of the Owl", e["item"]);
        Assert.AreEqual(2L, e["quality"]);
        Assert.AreEqual("|cnIQ2:|Hitem:15244::::::::44:1486:::1:12720::::::|h[Razor Blade of the Owl]|h|r", e["link"]);
    }

    [TestMethod]
    public void ProducesTheJsonTheRelayExpects()
    {
        var json = JsonSerializer.Serialize(new { entries = HeraldFiles.ReadEntries(RealFile) });
        using var doc = JsonDocument.Parse(json);
        var e = doc.RootElement.GetProperty("entries")[0];
        Assert.AreEqual(JsonValueKind.Number, e.GetProperty("t").ValueKind);
        Assert.AreEqual(44, e.GetProperty("level").GetInt32());
        Assert.AreEqual("Tanaris", e.GetProperty("zone").GetString());
    }

    [TestMethod]
    public void ReadsTogetherListsAndFlags()
    {
        const string text = """
HeraldDB = {
["entries"] = {
{
["id"] = "a",
["kind"] = "levels",
["level"] = 60,
["maxLevel"] = true,
["with"] = {
"Ana Smith", -- [1]
"Theo", -- [2]
},
}, -- [1]
},
}
""";
        var e = HeraldFiles.ReadEntries(text).Single();
        Assert.IsTrue((bool)e["maxLevel"]!);
        CollectionAssert.AreEqual(new object[] { "Ana Smith", "Theo" }, (System.Collections.ICollection)e["with"]!);
    }

    [TestMethod]
    public void HandlesEscapesAndUnicode()
    {
        const string text = "X = { [\"a\"] = \"say \\\"hi\\\"\\nnext\", [\"b\"] = \"caf\\195\\169\", [\"c\"] = \"Zul'Farrak \u2014 ok\" }";
        var t = (LuaTable)LuaReader.ReadAssignments(text)["X"]!;
        Assert.AreEqual("say \"hi\"\nnext", t.Fields["a"]);
        Assert.AreEqual("café", t.Fields["b"]);
        Assert.AreEqual("Zul'Farrak \u2014 ok", t.Fields["c"]);
    }

    [TestMethod]
    public void HandlesNumbersBooleansAndNil()
    {
        var t = (LuaTable)LuaReader.ReadAssignments("X = { [\"n\"] = -3, [\"f\"] = 0.25, [\"e\"] = 1e+20, [\"y\"] = true, [\"z\"] = nil }")["X"]!;
        Assert.AreEqual(-3L, t.Fields["n"]);
        Assert.AreEqual(0.25, t.Fields["f"]);
        Assert.AreEqual(1e20, t.Fields["e"]);
        Assert.IsTrue((bool)t.Fields["y"]!);
        Assert.IsNull(t.Fields["z"]);
    }

    [TestMethod]
    public void ReadsSeveralVariablesAndSkipsComments()
    {
        var vars = LuaReader.ReadAssignments("-- a comment\nA = 1\n--[[ block\ncomment ]]\nB = { 1, 2, 3 }\n");
        Assert.AreEqual(1L, vars["A"]);
        Assert.HasCount(3, ((LuaTable)vars["B"]!).Items);
    }

    [TestMethod]
    public void EmptyOrMissingDataGivesNoEntries()
    {
        Assert.IsEmpty(HeraldFiles.ReadEntries(""));
        Assert.IsEmpty(HeraldFiles.ReadEntries("HeraldDB = { [\"entries\"] = {} }"));
        Assert.IsEmpty(HeraldFiles.ReadEntries("OtherAddonDB = { }"));
    }

    [TestMethod]
    public void EntriesWithoutAnIdAreSkipped()
    {
        var entries = HeraldFiles.ReadEntries("HeraldDB = { [\"entries\"] = { { [\"kind\"] = \"loot\" }, { [\"id\"] = \"ok\" } } }");
        Assert.HasCount(1, entries);
        Assert.AreEqual("ok", entries[0]["id"]);
    }

    [TestMethod]
    public void HalfWrittenFileThrowsInsteadOfGuessing()
    {
        Assert.ThrowsExactly<FormatException>(() => HeraldFiles.ReadEntries("HeraldDB = { [\"entries\"] = { { [\"id\"] = \"a"));
    }

    [TestMethod]
    public void AcceptsEitherWowFolder()
    {
        var root = Directory.CreateTempSubdirectory("herald-test-").FullName;
        try
        {
            var forever = Path.Combine(root, "_forever_");
            Directory.CreateDirectory(Path.Combine(forever, "WTF"));
            Assert.AreEqual(forever, HeraldFiles.NormalizeWowFolder(root));
            Assert.AreEqual(forever, HeraldFiles.NormalizeWowFolder(forever));
            Assert.IsNull(HeraldFiles.NormalizeWowFolder(Path.Combine(root, "nope")));
        }
        finally
        {
            Directory.Delete(root, true);
        }
    }

    [TestMethod]
    public void ReadsTheLiveFileIfPresent()
    {
        // On the developer's PC, also parse whatever Herald last saved.
        var wow = HeraldFiles.DetectWowFolder();
        if (wow == null) return;
        foreach (var file in HeraldFiles.FindHeraldFiles(wow))
        {
            var entries = HeraldFiles.ReadEntries(HeraldFiles.ReadShared(file));
            Assert.IsTrue(entries.All(e => e.ContainsKey("kind") && e.ContainsKey("t")));
        }
    }
}
