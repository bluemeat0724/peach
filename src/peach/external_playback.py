"""单资产、限时的外部播放器访问票据。签名密钥只存在于服务进程内。"""
from __future__ import annotations

import hashlib
import hmac
import time

TTL_SECONDS = 6 * 60 * 60


def issue(key: bytes, asset_id: int, *, origin: str = '', now: float | None = None) -> str:
    expires = int(time.time() if now is None else now) + TTL_SECONDS
    message = f"{asset_id}.{expires}.{origin}"
    signature = hmac.new(key, message.encode(), hashlib.sha256).hexdigest()
    return f"{expires}.{signature}"


def valid(key: bytes, asset_id: int, ticket: str, *, origin: str = '', now: float | None = None) -> bool:
    try:
        expires, signature = ticket.split(".")
        current = time.time() if now is None else now
        if not current < int(expires) <= current + TTL_SECONDS:
            return False
        expected = hmac.new(key, f"{asset_id}.{expires}.{origin}".encode(), hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, signature)
    except (ValueError, TypeError):
        return False


def resolve_mount_path(asset_path: str | None, asset_location: str | None, config) -> dict:
    """把账本路径拆成「存储根身份 + 相对路径」，供客户端按自己的挂载目录拼接。

    只读配置，不碰磁盘；不返回账本前缀。`.strm` 等非文件条目不可直读。
    """
    from pathlib import PureWindowsPath

    from . import media_libraries
    from .local_playback import FILE_EXTENSIONS

    unavailable = {'available': False}
    if not asset_path:
        return unavailable
    path = PureWindowsPath(asset_path)
    if path.suffix.lower() not in FILE_EXTENSIONS:
        return unavailable
    best = None
    for library in media_libraries.libraries(config):
        for root in library['roots']:
            declared = PureWindowsPath(root['root'])
            if root['location'] != asset_location or not path.is_relative_to(declared):
                continue
            if best is None or len(declared.parts) > len(PureWindowsPath(best[1]['root']).parts):
                best = (library, root)
    if best is None:
        return unavailable
    library, root = best
    parts = path.relative_to(PureWindowsPath(root['root'])).parts
    if not parts or any(part in ('.', '..') or '\x00' in part or '/' in part or '\\' in part for part in parts):
        return unavailable
    mount = str(root.get('mount') or '')
    return {
        'available': True,
        'root_id': root['root_id'],
        'library_name': library['name'],
        'location': root['location'],
        'server_mount': mount if mount.startswith('/') or root.get('transport') == 'smb' else '',
        'relative_path': '/'.join(parts),
    }
