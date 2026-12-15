; Inno Setup script for the KyoWorks Windows installer: KyoWorks-<version>-Setup.exe in build_out/kyoworks_release/.
; scripts/kyoworks_build.py runs it after the staging folder (build_out/kyoworks_stage/KyoWorks) is built and checked:
;   iscc /DAppVer=0.2.0 /DNumVer=0.2.0 /DStage=<staging folder> /DOutDir=<release folder> packaging/kyoworks.iss
; (NumVer: the version's numbers only, for the exe's version resource: 0.2.0-rc2 -> 0.2.0)
;
; Per user, no administrator rights: installs to %LOCALAPPDATA%\Programs\KyoWorks with a Start Menu shortcut, an optional
; desktop shortcut and an uninstaller (Settings > Apps), and offers to start KyoWorks at the end. Installing a newer
; version over an older one upgrades it in place (same AppId; the old program files are replaced). The app data
; (%LOCALAPPDATA%\KyoWorks: the models folder's path, the window's state) is a different folder: upgrades and the
; uninstaller leave it alone.

#ifndef AppVer
  #define AppVer "0.0.0"
#endif
#ifndef NumVer
  #define NumVer "0.0.0"
#endif
#ifndef Stage
  #define Stage "..\build_out\kyoworks_stage\KyoWorks"
#endif
#ifndef OutDir
  #define OutDir "..\build_out\kyoworks_release"
#endif

[Setup]
AppId={{6F2B8C1E-4A7D-4E39-9C52-8D1F0B7A3E64}
AppName=KyoWorks
AppVersion={#AppVer}
AppVerName=KyoWorks {#AppVer}
AppPublisher=kyoshin
AppPublisherURL=https://github.com/kyoshinusr/KyoWorks
AppSupportURL=https://github.com/kyoshinusr/KyoWorks/issues
AppUpdatesURL=https://github.com/kyoshinusr/KyoWorks/releases
VersionInfoVersion={#NumVer}
DefaultDirName={autopf}\KyoWorks
DefaultGroupName=KyoWorks
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutDir}
OutputBaseFilename=KyoWorks-{#AppVer}-Setup
SetupIconFile=icons\KyoWorks.ico
UninstallDisplayIcon={app}\KyoWorks.exe
UninstallDisplayName=KyoWorks
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[InstallDelete]
; an upgrade replaces the old program files (PyInstaller's _internal folder changes between versions)
Type: filesandordirs; Name: "{app}\_internal"

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\KyoWorks"; Filename: "{app}\KyoWorks.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\KyoWorks"; Filename: "{app}\KyoWorks.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\KyoWorks.exe"; Description: "{cm:LaunchProgram,KyoWorks}"; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent
; KyoWorks updating itself (scripts/kyoworks_update.py) runs this silently with /RELAUNCH=1: start the new version
Filename: "{app}\KyoWorks.exe"; WorkingDir: "{app}"; Flags: nowait; Check: Relaunch

[Code]
function Relaunch: Boolean;
begin
  Result := WizardSilent and (ExpandConstant('{param:RELAUNCH|0}') = '1');
end;
