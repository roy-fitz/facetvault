/** Friendly device label from a User-Agent string, e.g. "macOS · Chrome". */
export function friendlyUa(ua: string | null | undefined): string {
  if (!ua) return '未知设备';
  // Order matters: iOS UAs contain "like Mac OS X", Android contains "Linux",
  // Edge/Opera/Samsung UAs contain "Chrome/", Chrome UAs contain "Safari/".
  const os = /iPhone|iPod/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
    : /Android/.test(ua) ? 'Android'
    : /Windows NT|Win64|Win32/.test(ua) ? 'Windows'
    : /Macintosh|Mac OS X/.test(ua) ? 'macOS'
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Linux|X11/.test(ua) ? 'Linux'
    : '设备';
  const browser = /EdgA?\/|EdgiOS\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /SamsungBrowser\//.test(ua) ? 'Samsung Internet'
    : /CriOS\//.test(ua) ? 'Chrome'
    : /FxiOS\//.test(ua) ? 'Firefox'
    : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\/|Chromium\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari'
    : '浏览器';
  return `${os} · ${browser}`;
}
