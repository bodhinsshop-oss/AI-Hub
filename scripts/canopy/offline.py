# Appended only to the temporary test copy of Canopy's voice module.
# The SDK still builds real messages, but there are no devices or remote services.
from contextlib import nullcontext
from types import SimpleNamespace as _Obj
import ctypes as _c
import sounddevice as _sd
from google import genai as _genai
from google.genai import types as _types
import feed as _feed
import desktop as _desktop
import routing as _routing
from PIL import Image as _Image, ImageDraw as _Draw, ImageFont as _Font

_user = _c.windll.user32
_user.GetThreadDesktop.restype = _c.c_void_p
_name = _c.create_unicode_buffer(256)
assert _user.GetUserObjectInformationW(_c.c_void_p(_user.GetThreadDesktop(_c.windll.kernel32.GetCurrentThreadId())),
                                       2, _name, 512, None)
assert _name.value.startswith('AiHubCanopyTest')
_local = Path(os.environ['LOCALAPPDATA'])
assert (_local / 'fixture.txt').exists()


def _record(item):
    with (_local / 'events.txt').open('a') as log:
        log.write(item + '\n')


def _frame(bounds):
    # Synthetic pixels for full-desktop tests, never sample the user's displays.
    rows = _feed.layout()
    x, y, r, b = _feed.extent(rows) if bounds == 'all' else bounds
    image = _Image.new('RGB', (r-x, b-y), 'white')
    draw = _Draw.Draw(image)
    for i, (_, (l, t, _, _), _) in enumerate(rows, 1):
        draw.text((l-x+120, t-y+100), 'Alpine display ' + str(i), 'black',
                  font=_Font.truetype(str(Path(os.environ['WINDIR']) / 'Fonts' / 'segoeui.ttf'), 56))
    # Composite only the test window into the simulated desktop at its actual position.
    hwnd = _desktop.gui.FindWindow(None, 'Canopy sample document')
    if hwnd:
        left, top, _, _ = _desktop.gui.GetWindowRect(hwnd)
        image.paste(_routing.Target(hwnd).capture(), (left-x, top-y))
    return image


_desktop.frame = _routing.frame = _frame
_feed.video_for = lambda source: None
unseal = lambda value: 'offline-fake-key'


def _mic(**kwargs):
    _record('synthetic-microphone')
    return nullcontext()


_sd.RawInputStream = _mic
class _Output:
    def __enter__(self):
        _record('synthetic-speaker')
        return self
    def __exit__(self, *args):
        pass
    def abort(self):
        _record('speaker-stopped')
    def close(self):
        pass
_sd.RawOutputStream = lambda **kwargs: _Output()


class _Offline:
    async def __aenter__(self):
        self.queue = asyncio.Queue()
        _record('opened')
        return self

    async def __aexit__(self, *args):
        pass

    async def send_realtime_input(self, **data):
        if 'text' in data:
            self.queue.put_nowait(data['text'])

    async def send_tool_response(self, function_responses):
        if function_responses:
            self.queue.put_nowait('result ' + str(function_responses[0].response['result'][:35]))

    async def receive(self):
        msg = await self.queue.get()
        if msg == 'review example':
            tool = _types.FunctionCall(name='desktop', id=uuid_id(), args={'command': 'click Review'})
            yield _types.LiveServerMessage(tool_call=_types.LiveServerToolCall(function_calls=[tool]))
        else:
            answer = 'Offline reply · ' + msg
            yield _types.LiveServerMessage(server_content=_types.LiveServerContent(
                output_transcription=_types.Transcription(text=answer), turn_complete=True))


def uuid_id():
    import uuid
    return uuid.uuid4().hex


def _client(**kwargs):
    assert kwargs['api_key'] == 'offline-fake-key'
    return _Obj(aio=_Obj(live=_Obj(connect=lambda **kwargs: _Offline())))


_genai.Client = _client
