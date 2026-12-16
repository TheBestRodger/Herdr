#define ProfileDir "{%USERPROFILE}\.config\herdr-ru-en"

[Setup]
AppId=HerdrCustoms.RU-EN
AppName=Herdr RU/EN
AppVersion={#ReleaseVersion}
VersionInfoVersion={#ReleaseVersion}.0
DefaultDirName={localappdata}\Programs\Herdr-RU-EN
DefaultGroupName=Herdr RU-EN
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
MinVersion=10.0.17134
UninstallDisplayIcon={app}\herdr-app\herdr-app.exe
OutputBaseFilename=Herdr-RU-EN-Setup
WizardStyle=modern
Compression=lzma2
SolidCompression=yes

[Languages]
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "{#Payload}\herdr-app\*"; DestDir: "{app}\herdr-app"; Flags: ignoreversion recursesubdirs
Source: "{#Payload}\herdr-core\*"; DestDir: "{app}\herdr-core"; Flags: ignoreversion recursesubdirs
Source: "{#Payload}\herdr-core\herdr-core.exe"; DestDir: "{app}\herdr-core"; DestName: "hc.exe"; Flags: ignoreversion
Source: "{#Payload}\profile\mods\*"; DestDir: "{#ProfileDir}\mods"; Flags: ignoreversion recursesubdirs
Source: "{#Payload}\profile\layouts\*"; DestDir: "{#ProfileDir}\layouts"; Flags: ignoreversion recursesubdirs
Source: "{#Payload}\profile\themes\herdr-night-run.json"; DestDir: "{#ProfileDir}\themes"; Flags: ignoreversion
Source: "{#Payload}\profile\keys.json"; DestDir: "{#ProfileDir}"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "shared.json"; DestDir: "{#ProfileDir}"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "Start-Herdr.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Payload}\source\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Payload}\source\NOTICE"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Payload}\source\INSTALL-RU.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Herdr RU-EN"; Filename: "{app}\Start-Herdr.cmd"; WorkingDir: "{%USERPROFILE}"; IconFilename: "{app}\herdr-app\herdr-app.exe"; Flags: runminimized
