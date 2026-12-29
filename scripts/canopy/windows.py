"""Offline Canopy integration checks on a new, noninteractive Windows desktop.

Run with the Canopy interpreter and pass its app folder. No user preferences
are copied. Only the temporary copy has test doubles for Google and audio.
"""
import ctypes as c
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import uuid

import pywin32_bootstrap
import win32api as api
import win32con as con
import win32event as event
import win32process as proc

base = Path(__file__).resolve().parent
root = base.parents[1]
u = c.windll.user32


def desktop_name():
    u.GetThreadDesktop.restype = c.c_void_p
    handle = u.GetThreadDesktop(c.windll.kernel32.GetCurrentThreadId())
    name = c.create_unicode_buffer(256)
    assert u.GetUserObjectInformationW(c.c_void_p(handle), 2, name, 512, None)
    return name.value


def sample():
    assert desktop_name() == os.environ['HUB_CANOPY_DESKTOP']
    from PySide6.QtWidgets import QApplication, QWidget, QVBoxLayout, QLabel, QPushButton
    app = QApplication([])
    w = QWidget()
    w.setWindowTitle('Canopy sample document')
    w.setStyleSheet('QWidget{background:white;color:black;font:24pt Segoe UI} QPushButton{padding:12px;border:2px solid #333}')
    layout = QVBoxLayout(w)
    layout.addWidget(QLabel('Project Alpine'))
    layout.addWidget(QLabel('Design review on Friday at noon'))
    button = QPushButton('Review')
    def clicked():
        with Path(os.environ['LOCALAPPDATA'], 'clicked.txt').open('a') as f:
            f.write('review')
    button.clicked.connect(clicked)
    layout.addWidget(button)
    w.resize(780, 340)
    second = next((s for s in app.screens() if s != app.primaryScreen()), app.primaryScreen())
    area = second.availableGeometry()
    w.move(area.left() + 28, area.bottom() - 400)
    w.show()
    Path(os.environ['LOCALAPPDATA'], 'fixture.txt').write_text('ready')
    app.exec()


def prepare(source, local):
    engine = local / 'Canopy'
    dst = engine / 'app'
    dst.mkdir(parents=True)
    # Only the engine code. Keep this scratch install completely separate from the real one.
    for name in ('desktop', 'feed', 'pointer', 'routing', 'parallel', 'voice'):
        shutil.copyfile(source / (name + '.py'), dst / (name + '.py'))
    (dst / 'canopy.pyw').write_text('raise SystemExit(0)\n')
    (engine / 'preferences.json').write_text(json.dumps({'key': 'offline', 'approveAll': True, 'startLive': True}))
    with (dst / 'voice.py').open('a', encoding='utf8') as stream:
        stream.write('\n' + (base / 'offline.py').read_text(encoding='utf8'))
    runtime = engine / 'runtime'
    exe = Path(sys.executable)
    scripts = runtime / 'Scripts'
    scripts.mkdir(parents=True)
    if (exe.parent.parent / 'pyvenv.cfg').exists():
        shutil.copyfile(exe.parent.parent / 'pyvenv.cfg', runtime / 'pyvenv.cfg')
        for f in ('python.exe', 'pythonw.exe'):
            shutil.copyfile(exe.parent / f, scripts / f)
        packages = runtime / 'Lib' / 'site-packages'
        packages.mkdir(parents=True)
        site_path = str(exe.parent.parent / 'Lib' / 'site-packages')
        (packages / 'canopy-test.pth').write_text('import site; site.addsitedir(' + ascii(site_path) + ')\n')
    else:
        for p in exe.parent.iterdir():
            if p.is_file() and p.suffix in ('.exe', '.dll', '.pyd', '.zip'):
                shutil.copyfile(p, scripts / p.name)
        pth = next(exe.parent.glob('python*._pth'))
        paths = [str((exe.parent / p).resolve()) for p in pth.read_text().splitlines() if p and p != '..\\app']
        (scripts / pth.name).write_text('\n'.join(paths))


def run():
    src = Path(sys.argv[1]).resolve()
    u.CreateDesktopW.restype = c.c_void_p
    name = 'AiHubCanopyTest' + uuid.uuid4().hex
    desk = u.CreateDesktopW(name, None, None, 0, 0x1ff, None)
    if not desk:
        raise c.WinError()
    si = proc.STARTUPINFO()
    si.lpDesktop = name
    si.dwFlags = con.STARTF_USESTDHANDLES
    si.hStdInput, si.hStdOutput, si.hStdError = [api.GetStdHandle(i) for i in (-10, -11, -12)]
    for handle in (si.hStdInput, si.hStdOutput, si.hStdError):
        if handle:
            api.SetHandleInformation(handle, 1, 1)
    try:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as test:
            local = Path(test)
            prepare(src, local)
            env = dict(os.environ, LOCALAPPDATA=test, HUB_CANOPY_DESKTOP=name, PYTHONUTF8='1')
            for k in list(env):
                if 'API_KEY' in k or k in ('ELECTRON_RUN_AS_NODE', 'GOOGLE_APPLICATION_CREDENTIALS'):
                    env.pop(k)
            def start(args):
                return proc.CreateProcess(args[0], subprocess.list2cmdline(args), None, None, True,
                                          con.CREATE_NO_WINDOW, env, str(root), si)[0]
            sample_process = start([sys.executable, '-B', '-u', str(Path(__file__).resolve()), '--sample'])
            try:
                cmd = [shutil.which('node'), str(base / 'smoke.mjs'), *sys.argv[2:]]
                node = start(cmd)
                if event.WaitForSingleObject(node, 160000):
                    api.TerminateProcess(node, 1)
                    raise TimeoutError('Canopy smoke check timed out')
                raise SystemExit(proc.GetExitCodeProcess(node))
            finally:
                if event.WaitForSingleObject(sample_process, 0):
                    api.TerminateProcess(sample_process, 0)
                    event.WaitForSingleObject(sample_process, 2000)
    finally:
        u.CloseDesktop(c.c_void_p(desk))


if __name__ == '__main__':
    if sys.argv[1:] == ['--sample']:
        sample()
    else:
        run()
