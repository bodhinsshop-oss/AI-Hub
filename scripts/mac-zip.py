"""Assemble unsigned, offline Mac preview bundles on a Windows build host.

Keep Electron.app intact, including original symlinks and Mach-O files.
A small bundle launcher opens the local web assets with that runtime.
The normal Mac-native release path remains npm run dist:mac.
"""
import hashlib
import json
import os
import plistlib
import stat
import struct
import subprocess
import sys
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
output = Path(sys.argv[1]) if len(sys.argv)>1 else root/'release'
output.mkdir(parents=True,exist_ok=True)
meta = json.loads((root/'package.json').read_text())
version = meta['version']
runtime = json.loads((root/'node_modules/electron/package.json').read_text())['version']
hashes = json.loads((root/'node_modules/electron/checksums.json').read_text())
prefix='AI Hub.app/Contents/'
assets=prefix+'Resources/'
launcher=b'''#!/bin/sh
set -eu
cd "$(dirname "$0")/../Resources"
unset ELECTRON_RUN_AS_NODE
export AI_HUB_BUNDLE=1
exec "$PWD/Runtime/Electron.app/Contents/MacOS/Electron" "$PWD/app"
'''
icondata=(root/'assets/icon.png').read_bytes()
icns=b'icns'+struct.pack('>I',len(icondata)+16)+b'ic10'+struct.pack('>I',len(icondata)+8)+icondata

def entry(z,name,content,perms=0o644):
    info=zipfile.ZipInfo(name)
    info.create_system=3
    info.external_attr=(stat.S_IFREG|perms)<<16
    z.writestr(info,content,compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)

for arch in ('arm64','x64'):
    filename='electron-v'+runtime+'-darwin-'+arch+'.zip'
    fetch="""const {downloadArtifact}=require('@electron/get');downloadArtifact({
      version:require('./node_modules/electron/package.json').version,artifactName:'electron',platform:'darwin',
      arch:process.argv[1],checksums:require('./node_modules/electron/checksums.json')
    }).then(path=>console.log(path))"""
    path=Path(subprocess.check_output(['node','-e',fetch,arch],cwd=root,text=True).strip().splitlines()[-1])
    with path.open('rb') as src:
        if hashlib.file_digest(src,'sha256').hexdigest()!=hashes[filename]:
            raise ValueError('Unexpected Electron checksum')
    target=output/f'AI-Hub-{version}-mac-{arch}.zip'
    with zipfile.ZipFile(path) as source, zipfile.ZipFile(target,'w') as z:
        info=plistlib.loads(source.read('Electron.app/Contents/Info.plist'))
        plist=dict(CFBundleName='AI Hub',CFBundleDisplayName='AI Hub',CFBundleIdentifier=meta['build']['appId'],
            CFBundleExecutable='AI Hub',CFBundleIconFile='app.icns',CFBundleVersion=version,CFBundleShortVersionString=version,
            CFBundlePackageType='APPL',CFBundleInfoDictionaryVersion='6.0',NSHighResolutionCapable=True,
            LSMinimumSystemVersion=info.get('LSMinimumSystemVersion','13.0'))
        entry(z,prefix+'Info.plist',plistlib.dumps(plist))
        entry(z,prefix+'MacOS/AI Hub',launcher,0o755)
        entry(z,assets+'app.icns',icns)
        entry(z,assets+'app/package.json',json.dumps({k:meta[k] for k in ('name','version','main','type','productName','description','author')}))
        for d in ['desktop','dist','assets','phantom']:
            for f in (root/d).rglob('*'):
                if f.is_file(): entry(z,assets+'app/'+f.relative_to(root).as_posix(),f.read_bytes())
        for name in source.namelist():
            if name.startswith('/') or '..' in name.split('/'):raise ValueError('Invalid ZIP entry')
            f=source.getinfo(name)
            dst=zipfile.ZipInfo(assets+'Runtime/'+name,f.date_time)
            dst.create_system=f.create_system
            dst.external_attr=f.external_attr
            z.writestr(dst,source.read(f),compress_type=zipfile.ZIP_DEFLATED,compresslevel=5)
    with zipfile.ZipFile(target) as z:
        if z.testzip() is not None: raise ValueError('Invalid ZIP CRC')
        assert z.read(assets+'app/desktop/main.mjs')==(root/'desktop/main.mjs').read_bytes()
        assert z.getinfo(prefix+'MacOS/AI Hub').external_attr>>16&0o111
        assert z.getinfo(assets+'Runtime/Electron.app/Contents/MacOS/Electron').external_attr>>16&0o111
        assert any(stat.S_ISLNK(i.external_attr>>16) for i in z.infolist())
        assert plistlib.loads(z.read(prefix+'Info.plist'))['CFBundleVersion']==version
        print(arch, target, len(z.namelist()),'verified archive entries')
