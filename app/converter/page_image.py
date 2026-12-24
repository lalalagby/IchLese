"""Decode one managed static PNG/JPEG. Originals are never rewritten."""
import base64
import hashlib
import io
import json
import struct
import sys
from pathlib import Path
from PIL import Image, ImageFile, __version__


def preview(image, side=1600):
    if image.mode.startswith('I;16'):
        with image.convert('I') as gray:
            gray.thumbnail((side, side), Image.Resampling.LANCZOS)
            with gray.point([round(v / 257) for v in range(65536)], 'L') as mapped:
                return mapped.convert('RGBA')
    if image.mode in ('RGBA', 'LA'):
        with image.convert({'RGBA': 'RGBa', 'LA': 'La'}[image.mode]) as premultiplied:
            premultiplied.thumbnail((side, side), Image.Resampling.LANCZOS)
            result = premultiplied.convert(image.mode)
            if image.mode == 'RGBA':
                return result
            with result:
                return result.convert('RGBA')
    image.thumbnail((side, side), Image.Resampling.LANCZOS)
    return image.convert('RGBA')


def decode(request):
    if __version__ != '12.3.0' or ImageFile.LOAD_TRUNCATED_IMAGES:
        raise ValueError('decoder-version')
    if sys.platform == 'linux':
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (1280 * 1048576, 1280 * 1048576))
        resource.setrlimit(resource.RLIMIT_FSIZE, (64 * 1048576, 64 * 1048576))
    source = Path(request['source'])
    size = source.stat().st_size
    if not 0 < size <= 20971520:
        raise ValueError('image-budget')
    cover_mode = request.get('coverMode')
    if cover_mode is not None:
        if cover_mode not in ('validate', 'thumbnail'):
            raise ValueError('invalid-cover-mode')
        # The digest, full decode and preview must describe the same bounded bytes.
        with source.open('rb') as stream:
            snapshot = stream.read(20971521)
        if len(snapshot) != size:
            raise ValueError('source-changed')
        def open_input():
            return io.BytesIO(snapshot)
    else:
        def open_input():
            return source.open('rb')
    # acTL also identifies the valid single-animation-frame APNG form.
    with open_input() as stream:
        if stream.read(8) == b'\x89PNG\r\n\x1a\n':
            while True:
                head = stream.read(8)
                if len(head) != 8:
                    raise ValueError('invalid-png')
                length, kind = struct.unpack('>I4s', head)
                if kind == b'acTL':
                    raise ValueError('animation')
                if length > size or stream.tell() + length + 4 > size:
                    raise ValueError('invalid-png')
                stream.seek(length + 4, 1)
                if kind == b'IEND':
                    break
    with open_input() as stream, Image.open(stream, formats=['PNG', 'JPEG']) as image:
        width, height = image.size
        mime = {'PNG': 'image/png', 'JPEG': 'image/jpeg'}[image.format]
        if width < 1 or height < 1 or width * height > 40000000:
            raise ValueError('image-budget')
        if getattr(image, 'n_frames', 1) != 1 or getattr(image, 'is_animated', False):
            raise ValueError('animation')
        image.verify()
    with open_input() as stream, Image.open(stream, formats=['PNG', 'JPEG']) as image:
        image.load()
        if cover_mode:
            result = {'mediaType': mime, 'bytes': size, 'sha256': hashlib.sha256(snapshot).hexdigest()}
            if cover_mode == 'thumbnail':
                with preview(image, 320) as thumb, io.BytesIO() as encoded:
                    thumb.info.clear()
                    thumb.save(encoded, format='PNG')
                    result['thumbnail'] = base64.b64encode(encoded.getvalue()).decode('ascii')
            return result
        with preview(image) as output:
            with Path(request['preview']).open('xb') as stream:
                output.save(stream, format='PNG')
    return {'mediaType': mime, 'width': width, 'height': height,
            'byteLength': size, 'sha256': hashlib.sha256(source.read_bytes()).hexdigest()}


if __name__ == '__main__':
    sys.stdin.reconfigure(encoding='utf-8')
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        print(json.dumps(decode(json.loads(sys.stdin.readline()))))
    except Exception:
        sys.exit(1)
