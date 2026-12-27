Set fso = CreateObject("Scripting.FileSystemObject")
base = fso.GetParentFolderName(WScript.ScriptFullName)
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = base
shell.Run """" & base & "\node\node.exe"" """ & base & "\server.js""", 0, False
WScript.Sleep 1500
port = "17890"
portFile = base & "\port.txt"
If fso.FileExists(portFile) Then
  Set f = fso.OpenTextFile(portFile, 1)
  port = Trim(f.ReadLine())
  f.Close
End If
shell.Run "http://127.0.0.1:" & port, 1, False
