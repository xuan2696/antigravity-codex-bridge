Option Explicit

' Set the local HTTP proxy port here (default: 7897).
Const PROXY_URL = "http://127.0.0.1:7897"

Dim shell, env, fs, exePath
Set shell = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")

exePath = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\Antigravity\Antigravity.exe"
If Not fs.FileExists(exePath) Then
    exePath = shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\Antigravity\Antigravity.exe"
End If
If Not fs.FileExists(exePath) Then
    MsgBox "Antigravity.exe was not found. Install Antigravity or edit exePath in this script to match your installation.", vbExclamation, "Antigravity Proxy Launcher"
    WScript.Quit 1
End If

' These variables apply only to the launched process and its children.
Set env = shell.Environment("Process")
env("HTTP_PROXY") = PROXY_URL
env("HTTPS_PROXY") = PROXY_URL
env("ALL_PROXY") = PROXY_URL
' Keep loopback services and local API gateways direct.
env("NO_PROXY") = "localhost,127.0.0.1,::1"

shell.Run Chr(34) & exePath & Chr(34), 1, False
