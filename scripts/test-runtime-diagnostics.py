#!/usr/bin/env python3
"""Verify diagnostic privacy and bounded behavior with a blocked output sink."""
from pathlib import Path
import subprocess
import argparse
import os
import tempfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = 'using Microsoft.Extensions.Logging;using Modeller.Mcp;using System.Text;\nvar original=Console.Error;var writer=new StringWriter();Console.SetError(writer);\ntry{await using var p=new RuntimeDiagnostics();var logger=p.CreateLogger("synthetic");logger.Log(LogLevel.Error,new EventId(7),new{token="private-tool-content"},new InvalidOperationException("private-exception-message"),(_,_)=>throw new Exception("Formatter must not execute"));}finally{Console.SetError(original);}\nvar text=writer.ToString();if(text.Contains("private-")||!text.Contains("System.InvalidOperationException")||!text.Contains("modelling_runtime_diagnostic"))throw new Exception("Unsafe diagnostics");\nvar blocked=new BlockedWriter();Console.SetError(blocked);\ntry{await using var p=new RuntimeDiagnostics();var logger=p.CreateLogger("synthetic");var start=System.Diagnostics.Stopwatch.StartNew();for(var i=0;i<1000;i++)logger.LogWarning(new InvalidOperationException("private"),"private-state");if(start.Elapsed>TimeSpan.FromSeconds(1))throw new Exception("Logging blocked request");await Task.Delay(50);blocked.Release();await p.DisposeAsync();if(blocked.Writes>17)throw new Exception("Unbounded diagnostic queue");}finally{Console.SetError(original);}\nConsole.WriteLine("PASS safe non-blocking bounded runtime diagnostics");\nsealed class BlockedWriter:TextWriter { public override Encoding Encoding=>Encoding.UTF8;private readonly TaskCompletionSource release=new(TaskCreationOptions.RunContinuationsAsynchronously);public int Writes;public override Task WriteLineAsync(string? value){Interlocked.Increment(ref Writes);return release.Task;}public void Release()=>release.TrySetResult(); }\n\n'
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--sdk-image')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="modivara-diagnostics-") as directory:
        root = Path(directory)
        project = ET.Element("Project", Sdk="Microsoft.NET.Sdk")
        properties = ET.SubElement(project, "PropertyGroup")
        for key, value in {"OutputType": "Exe", "TargetFramework": "net10.0", "Nullable": "enable", "ImplicitUsings": "enable"}.items():
            ET.SubElement(properties, key).text = value
        items = ET.SubElement(project, "ItemGroup")
        ET.SubElement(items, "ProjectReference", Include=str((Path("/repo") if args.sdk_image else ROOT) / "dotnet/Modeller.Mcp/Modeller.Mcp.csproj"))
        ET.ElementTree(project).write(root / "Probe.csproj", encoding="unicode")
        (root / "Program.cs").write_text(FIXTURE)
        command = ["dotnet", "run", "--project", str(Path("/fixture") / "Probe.csproj" if args.sdk_image else root / "Probe.csproj"), "-c", "Release", "-p:NuGetAudit=false"]
        if args.sdk_image:
            command = ["docker", "run", "--rm", "-v", str(ROOT)+":/repo", "-v", str(root)+":/fixture",
                       "-v", "/tmp/modeller-dotnet-nuget:/root/.nuget/packages", "-e",
                       "MODELLER_FIXTURE_OWNER="+str(os.getuid())+":"+str(os.getgid()), "-w", "/repo", args.sdk_image,
                       "sh", "-c", 'trap \'chown -R "$MODELLER_FIXTURE_OWNER" /fixture\' EXIT\ndotnet "$@"',
                       "diagnostic-fixture"] + command[1:]
        result = subprocess.run(command, check=True, capture_output=True, text=True, timeout=90)
        print(result.stdout.strip())

if __name__ == "__main__":
    main()
