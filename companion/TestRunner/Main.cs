// Runs the HeraldCompanion.Tests files without the MSTest adapter, as one bundled program, because
// Windows Smart App Control can block the unsigned test DLL that `dotnet test` loads; this runner is published as one self-contained program instead (see the README).
using System.Reflection;
int pass = 0, fail = 0;
foreach (var type in Assembly.GetExecutingAssembly().GetTypes().Where(t => t.GetCustomAttribute<TestClassAttribute>() != null))
{
    var methods = type.GetMethods();
    var init = methods.FirstOrDefault(m => m.GetCustomAttribute<TestInitializeAttribute>() != null);
    var cleanup = methods.FirstOrDefault(m => m.GetCustomAttribute<TestCleanupAttribute>() != null);
    foreach (var m in methods.Where(m => m.GetCustomAttribute<TestMethodAttribute>() != null))
    {
        var obj = Activator.CreateInstance(type)!;
        try
        {
            init?.Invoke(obj, null);
            var r = m.Invoke(obj, null);
            if (r is Task t) t.GetAwaiter().GetResult();
            pass++; Console.WriteLine($"  ok   {type.Name}.{m.Name}");
        }
        catch (Exception ex)
        {
            fail++; Console.WriteLine($"  FAIL {type.Name}.{m.Name}: {(ex is TargetInvocationException tie ? tie.InnerException : ex)?.Message}");
        }
        finally { try { cleanup?.Invoke(obj, null); } catch { } }
    }
}
Console.WriteLine($"pass {pass}, fail {fail}");
return fail == 0 ? 0 : 1;
