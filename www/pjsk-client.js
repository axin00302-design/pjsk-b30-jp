/**
 * Project SEKAI JP client for the Capacitor Android app.
 *
 * The app uses a small native plugin (SekaiHttp) for HTTP and for the
 * AWS WAF CAPTCHA WebView.  This file implements the JP game protocol:
 *   - CloudFront signed cookies
 *   - AES-128-CBC + MessagePack bodies
 *   - transfer-code (inherit) verification
 *   - credential login + suite download
 *
 * Protocol values are editable in the app and saved to localStorage.
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'pjsk_jp_protocol_config_v2';
  const WAF_TOKEN_KEY = 'pjsk_jp_waf_token_v1';
  const INSTALL_KEY = 'pjsk_jp_install_v1';
  const LOGIN_KEY = 'pjsk_jp_login_v1';
  const GUEST_KEY = 'pjsk_jp_guest_v1';
  const DEVICE_KEY = 'pjsk_jp_device_id_v1';
  const CREDENTIAL_JWT_KEYS = [
    {
      name: 'jp_gQs3',
      value: 'gQs3UFif5PCEB7cSB94YUccwrsQMGgaLLAfG5nX7R47URtxbWEyk5rc4tkT3we7u'
    },
    {
      name: 'jp_uTTs',
      value:
        'uTTsGUAtl1sbMOiH9DINt_c2-plh1tRwQ-ngSxXCyNpInVawktIbtwdskMXlEzffyQKPMsbIEOb_vBwc2DCv7r'
    },
    {
      name: 'jp_inherit',
      value:
        'dRmS5U3jP9XJDFzoI7eeXhzT826v2qJRO9n14h9JR1phTL6so3v7YBiODRdrrfMOl3Y8FOI3pS5UTYC5'
    },
    {
      name: 'en_DiP69',
      value:
        'DiP69EEp2O73eNY6kh8em1JzOcouhg3l4uQy7n8T5cQ52RVPb1IgzN1sjnM3J37E'
    }
  ];

  const ISSUE_URL = 'https://issue.sekai.colorfulpalette.org/api/signature';
  const CAPTCHA_PAGE =
    'https://production-game-api.sekai.colorfulpalette.org/5976531ca8df6f0921400589abb9abce?lang=ja-JP';
  const DEVICE_MODEL = 'Google Pixel 7 Pro';
  const ANDROID_OS = 'Android OS 14 / API-34';

  const DEFAULT_CONFIG = {
    apiBase: 'https://production-game-api.sekai.colorfulpalette.org/api',
    appVersion: '7.2.0',
    appHash: '26c5fc54-a5bf-4a00-9f1b-f1bf93275465',
    unityVersion: '2022.3.62f2',
    dataVersion: '7.2.0.11',
    assetVersion: '7.2.0.10',
    aesKeyHex: '6732666343305a637a4e394d544a3631',
    aesIvHex: '6d737833495630693958453575595a31',
    inheritKey:
      'dRmS5U3jP9XJDFzoI7eeXhzT826v2qJRO9n14h9JR1phTL6so3v7YBiODRdrrfMOl3Y8FOI3pS5UTYC5'
  };

  function safeJsonParse(text, fallback) {
    if (!text) return fallback;
    try {
      return JSON.parse(text);
    } catch (e) {
      return fallback;
    }
  }

  function loadJson(key, fallback) {
    try {
      return safeJsonParse(global.localStorage.getItem(key), fallback);
    } catch (e) {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      global.localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {}
  }

  function removeKey(key) {
    try {
      global.localStorage.removeItem(key);
    } catch (e) {}
  }

  function uuid() {
    try {
      if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID();
    } catch (e) {}
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function loadInstallInfo() {
    let info = loadJson(INSTALL_KEY, null);
    if (!info || !info.installId) {
      info = { installId: uuid(), xif: uuid(), xkc: uuid() };
      saveJson(INSTALL_KEY, info);
    }
    if (!info.xif) info.xif = uuid();
    if (!info.xkc) info.xkc = uuid();
    saveJson(INSTALL_KEY, info);
    return info;
  }

  function normalizeConfig(raw) {
    const next = {};
    const source = raw && typeof raw === 'object' ? raw : {};
    Object.keys(DEFAULT_CONFIG).forEach(function (key) {
      let value = source[key];
      if (value === undefined || value === null) value = '';
      value = String(value).trim();
      if (!value) value = DEFAULT_CONFIG[key];
      next[key] = value;
    });
    return next;
  }

  let currentConfig = normalizeConfig(loadJson(STORAGE_KEY, null));
  saveJson(STORAGE_KEY, currentConfig);

  function notifyConfigChanged() {
    try {
      if (typeof global.dispatchEvent === 'function' && typeof global.CustomEvent === 'function') {
        global.dispatchEvent(new global.CustomEvent('pjsk-config-updated'));
      }
    } catch (e) {}
  }

  function getConfig() {
    const copy = {};
    Object.keys(currentConfig).forEach(function (key) {
      copy[key] = currentConfig[key];
    });
    return copy;
  }

  function setConfig(partial) {
    const merged = {};
    Object.keys(currentConfig).forEach(function (key) {
      merged[key] = currentConfig[key];
    });
    if (partial && typeof partial === 'object') {
      Object.keys(partial).forEach(function (key) {
        merged[key] = partial[key];
      });
    }
    currentConfig = normalizeConfig(merged);
    saveJson(STORAGE_KEY, currentConfig);
    notifyConfigChanged();
    return getConfig();
  }

  const session = {
    cookie: '',
    wafToken: '',
    sessionToken: '',
    deviceId: '',
    install: loadInstallInfo()
  };
  try {
    session.wafToken = global.localStorage.getItem(WAF_TOKEN_KEY) || '';
    session.deviceId = global.localStorage.getItem(DEVICE_KEY) || '';
  } catch (e) {}

  function saveDeviceId(value) {
    session.deviceId = value ? String(value) : '';
    try {
      if (session.deviceId) {
        global.localStorage.setItem(DEVICE_KEY, session.deviceId);
      } else {
        global.localStorage.removeItem(DEVICE_KEY);
      }
    } catch (e) {}
  }

  function getNativePlugin() {
    return (
      global.Capacitor &&
      global.Capacitor.Plugins &&
      global.Capacitor.Plugins.SekaiHttp
    );
  }

  function isCapacitorNative() {
    return !!(
      global.Capacitor &&
      global.Capacitor.isNativePlatform &&
      global.Capacitor.isNativePlatform()
    );
  }

  function bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return global.btoa(binary);
  }

  function base64ToBytes(text) {
    if (!text) return new Uint8Array(0);
    const binary = global.atob(text);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }

  function getHeader(headers, name) {
    if (!headers) return '';
    const target = String(name).toLowerCase();
    const keys = Object.keys(headers);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === target) {
        const value = headers[keys[i]];
        return value === undefined || value === null ? '' : String(value);
      }
    }
    return '';
  }

  function toUint8Array(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    return new Uint8Array(0);
  }

  async function nativeRequest(method, url, headers, bodyBytes) {
    const plugin = getNativePlugin();
    if (!plugin || !plugin.request) {
      throw new Error('原生网络插件未加载，请重新安装 APK。');
    }
    const options = { method: method, url: url, headers: headers || {} };
    if (bodyBytes && bodyBytes.length) {
      options.body = bytesToBase64(bodyBytes);
    }
    const res = await plugin.request(options);
    return {
      status: Number(res && res.status) || 0,
      headers: (res && res.headers) || {},
      body: res && res.body ? base64ToBytes(res.body) : new Uint8Array(0),
      url: (res && res.url) || url
    };
  }

  function isCaptchaResponse(res) {
    const action = getHeader(res.headers, 'x-amzn-waf-action').toLowerCase();
    return action === 'captcha' || action === 'verify';
  }

  function isCloudFrontKeyError(res) {
    if (res.status !== 403) return false;
    const contentType = getHeader(res.headers, 'content-type').toLowerCase();
    const text = res.body.length
      ? new TextDecoder('utf-8').decode(res.body.subarray(0, 800))
      : '';
    return (
      text.indexOf('MissingKey') >= 0 ||
      text.indexOf('Missing Key-Pair-Id') >= 0 ||
      contentType.indexOf('xml') >= 0
    );
  }

  async function refreshCookie() {
    const res = await nativeRequest(
      'POST',
      ISSUE_URL,
      {
        'User-Agent': 'UnityPlayer/' + currentConfig.unityVersion + ' (UnityWebRequest/1.0, libcurl/8.10.1-DEV)',
        Accept: '*/*'
      },
      null
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error('获取 CDN 会话失败 (HTTP ' + res.status + ')');
    }
    const rawCookie = getHeader(res.headers, 'set-cookie');
    if (!rawCookie) throw new Error('获取 CDN 会话失败：响应没有 Set-Cookie');
    const cookieNames = [
      'CloudFront-Policy',
      'CloudFront-Signature',
      'CloudFront-Key-Pair-Id'
    ];
    const pairs = [];
    String(rawCookie)
      .split(';')
      .forEach(function (part) {
        const text = part.trim();
        const index = text.indexOf('=');
        if (index <= 0) return;
        const name = text.slice(0, index).trim();
        if (cookieNames.indexOf(name) >= 0) pairs.push(text);
      });
    if (!pairs.length) throw new Error('获取 CDN 会话失败：没有解析到 CloudFront Cookie');
    const cookie = pairs.join('; ');
    session.cookie = cookie;
    return cookie;
  }

  function buildHeaders(extra, omitHeaders) {
    const config = currentConfig;
    const install = session.install;
    const headers = {
      'Content-Type': 'application/octet-stream',
      Accept: 'application/octet-stream',
      'Accept-Encoding': 'identity',
      'User-Agent':
        'UnityPlayer/' + config.unityVersion + ' (UnityWebRequest/1.0, libcurl/8.10.1-DEV)',
      'X-App-Version': config.appVersion,
      'X-App-Hash': config.appHash,
      'X-Asset-Version': config.assetVersion,
      'X-Data-Version': config.dataVersion,
      'X-Platform': 'Android',
      'X-DeviceModel': DEVICE_MODEL,
      'X-OperatingSystem': ANDROID_OS,
      'X-Unity-Version': config.unityVersion,
      'X-Install-Id': install.installId,
      'X-IF': install.xif,
      'X-KC': install.xkc,
      'X-AI': 'adjust-unissued',
      'X-MA': '',
      'X-GA': '',
      'X-Request-Id': uuid(),
      'X-AWS-WAF-Token': session.wafToken || 'none'
    };
    if (session.cookie) headers.cookie = session.cookie;
    if (session.sessionToken) headers['X-Session-Token'] = session.sessionToken;
    if (extra) {
      Object.keys(extra).forEach(function (key) {
        if (extra[key] !== undefined && extra[key] !== null) headers[key] = extra[key];
      });
    }
    if (omitHeaders && omitHeaders.length) {
      const omit = {};
      omitHeaders.forEach(function (name) {
        omit[String(name).toLowerCase()] = true;
      });
      Object.keys(headers).forEach(function (key) {
        if (omit[key.toLowerCase()]) delete headers[key];
      });
    }
    return headers;
  }

  function report(onStatus, message) {
    if (typeof onStatus === 'function') {
      try {
        onStatus(message);
      } catch (e) {}
    }
  }

  async function solveCaptcha(onStatus) {
    const plugin = getNativePlugin();
    if (!plugin || !plugin.showCaptcha) {
      throw new Error('原生人机验证插件未加载，请重新安装 APK。');
    }
    if (!session.cookie) await refreshCookie();
    report(onStatus, '需要完成人机验证，请在弹出的页面中完成验证…');
    session.wafToken = '';
    removeKey(WAF_TOKEN_KEY);
    const res = await plugin.showCaptcha({
      url: CAPTCHA_PAGE,
      cookie: session.cookie
    });
    const token = res && res.token;
    if (!token) throw new Error('人机验证没有返回 token');
    session.wafToken = token;
    try {
      global.localStorage.setItem(WAF_TOKEN_KEY, token);
    } catch (e) {}
    report(onStatus, '人机验证成功，正在继续…');
    return token;
  }

  async function apiRequest(method, path, options) {
    const opts = options || {};
    const extraHeaders = opts.headers || {};
    const bodyBytes = opts.bodyBytes || null;
    const onStatus = opts.onStatus;
    let captchaCount = 0;
    let cookieCount = 0;
    let tokenResetCount = 0;
    const maxAttempts = opts.maxAttempts || 5;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (!session.cookie) await refreshCookie();
      const headers = buildHeaders(extraHeaders, opts.omitHeaders);
      const res = await nativeRequest(
        method,
        currentConfig.apiBase + path,
        headers,
        bodyBytes
      );
      const rotated = getHeader(res.headers, 'x-session-token');
      if (rotated) session.sessionToken = rotated;

      if (isCaptchaResponse(res)) {
        captchaCount++;
        if (captchaCount > 2) throw new Error('人机验证重复失败，请稍后再试。');
        await solveCaptcha(onStatus);
        continue;
      }
      if (isCloudFrontKeyError(res)) {
        cookieCount++;
        if (cookieCount > 2) throw new Error('CDN 会话刷新失败，请稍后再试。');
        report(onStatus, '正在刷新 CDN 会话…');
        session.cookie = '';
        await refreshCookie();
        continue;
      }
      if (res.status === 426 && session.wafToken && tokenResetCount === 0) {
        // An expired WAF token is sometimes reported as 426.  Retry once with
        // "none" so the edge can issue a CAPTCHA challenge.
        tokenResetCount++;
        session.wafToken = '';
        removeKey(WAF_TOKEN_KEY);
        report(onStatus, '人机验证状态已失效，正在重新验证…');
        continue;
      }
      return res;
    }
    throw new Error('请求多次重试后仍失败');
  }

  function getAesKeys() {
    const keyHex = currentConfig.aesKeyHex.trim();
    const ivHex = currentConfig.aesIvHex.trim();
    if (!/^[0-9a-fA-F]{32}$/.test(keyHex) || !/^[0-9a-fA-F]{32}$/.test(ivHex)) {
      throw new Error('AES Key/IV 必须是 32 位十六进制字符串');
    }
    if (!global.CryptoJS || !global.MessagePack) {
      throw new Error('加密库未加载，请重新打开 App');
    }
    return {
      key: global.CryptoJS.enc.Hex.parse(keyHex),
      iv: global.CryptoJS.enc.Hex.parse(ivHex)
    };
  }

  function uint8ArrayToWordArray(bytes) {
    const words = [];
    for (let i = 0; i < bytes.length; i++) {
      words[i >>> 2] |= bytes[i] << (24 - (i % 4) * 8);
    }
    return global.CryptoJS.lib.WordArray.create(words, bytes.length);
  }

  function wordArrayToUint8Array(wordArray) {
    const words = wordArray.words;
    const sigBytes = wordArray.sigBytes;
    const bytes = new Uint8Array(sigBytes);
    for (let i = 0; i < sigBytes; i++) {
      bytes[i] = (words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
    }
    return bytes;
  }

  function encryptPlainBytes(bytes, padding) {
    const keys = getAesKeys();
    const encrypted = global.CryptoJS.AES.encrypt(
      uint8ArrayToWordArray(bytes),
      keys.key,
      {
        iv: keys.iv,
        mode: global.CryptoJS.mode.CBC,
        padding: padding
      }
    );
    return wordArrayToUint8Array(encrypted.ciphertext);
  }

  function encryptMsgpack(value) {
    const packed = global.MessagePack.encode(value);
    return encryptPlainBytes(packed, global.CryptoJS.pad.Pkcs7);
  }

  function encryptEmptyRequest() {
    return encryptPlainBytes(new Uint8Array(0), global.CryptoJS.pad.Pkcs7);
  }

  function decodeMsgpackSafe(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const utf8 = new TextDecoder('utf-8');
    let offset = 0;

    function readUint64String() {
      const hi = view.getUint32(offset, false);
      const lo = view.getUint32(offset + 4, false);
      offset += 8;
      if (hi <= 0x1fffff) {
        return hi * 4294967296 + lo;
      }
      if (typeof BigInt === 'function') {
        return ((BigInt(hi) << BigInt(32)) | BigInt(lo)).toString();
      }
      return String(hi * 4294967296 + lo);
    }

    function readInt64String() {
      const hi = view.getInt32(offset, false);
      const lo = view.getUint32(offset + 4, false);
      offset += 8;
      if (hi >= -0x200000 && hi <= 0x1fffff) {
        return hi * 4294967296 + lo;
      }
      if (typeof BigInt === 'function') {
        return ((BigInt(hi) << BigInt(32)) | BigInt(lo)).toString();
      }
      return String(hi * 4294967296 + lo);
    }

    function readStr(len) {
      const s = utf8.decode(bytes.subarray(offset, offset + len));
      offset += len;
      return s;
    }

    function readBin(len) {
      const b = bytes.slice(offset, offset + len);
      offset += len;
      return b;
    }

    function readArray(len) {
      const arr = new Array(len);
      for (let i = 0; i < len; i++) arr[i] = readValue();
      return arr;
    }

    function readMap(len) {
      const obj = {};
      for (let i = 0; i < len; i++) {
        const k = readValue();
        obj[String(k)] = readValue();
      }
      return obj;
    }

    function readValue() {
      const type = bytes[offset++];
      if (type <= 0x7f) return type;
      if (type >= 0xe0) return type - 256;
      if ((type & 0xe0) === 0xa0) return readStr(type & 0x1f);
      if ((type & 0xf0) === 0x90) return readArray(type & 0x0f);
      if ((type & 0xf0) === 0x80) return readMap(type & 0x0f);

      switch (type) {
        case 0xc0: return null;
        case 0xc2: return false;
        case 0xc3: return true;
        case 0xc4: { const l = bytes[offset++]; return readBin(l); }
        case 0xc5: { const l = view.getUint16(offset, false); offset += 2; return readBin(l); }
        case 0xc6: { const l = view.getUint32(offset, false); offset += 4; return readBin(l); }
        case 0xc7: { const l = bytes[offset++]; offset += 1; return readBin(l); }
        case 0xc8: { const l = view.getUint16(offset, false); offset += 2; offset += 1; return readBin(l); }
        case 0xc9: { const l = view.getUint32(offset, false); offset += 4; offset += 1; return readBin(l); }
        case 0xca: { const v = view.getFloat32(offset, false); offset += 4; return v; }
        case 0xcb: { const v = view.getFloat64(offset, false); offset += 8; return v; }
        case 0xcc: return bytes[offset++];
        case 0xcd: { const v = view.getUint16(offset, false); offset += 2; return v; }
        case 0xce: { const v = view.getUint32(offset, false); offset += 4; return v; }
        case 0xcf: return readUint64String();
        case 0xd0: return view.getInt8(offset++);
        case 0xd1: { const v = view.getInt16(offset, false); offset += 2; return v; }
        case 0xd2: { const v = view.getInt32(offset, false); offset += 4; return v; }
        case 0xd3: return readInt64String();
        case 0xd4: { offset += 2; return null; }
        case 0xd5: { offset += 3; return null; }
        case 0xd6: { offset += 5; return null; }
        case 0xd7: { offset += 9; return null; }
        case 0xd8: { offset += 17; return null; }
        case 0xd9: { const l = bytes[offset++]; return readStr(l); }
        case 0xda: { const l = view.getUint16(offset, false); offset += 2; return readStr(l); }
        case 0xdb: { const l = view.getUint32(offset, false); offset += 4; return readStr(l); }
        case 0xdc: { const l = view.getUint16(offset, false); offset += 2; return readArray(l); }
        case 0xdd: { const l = view.getUint32(offset, false); offset += 4; return readArray(l); }
        case 0xde: { const l = view.getUint16(offset, false); offset += 2; return readMap(l); }
        case 0xdf: { const l = view.getUint32(offset, false); offset += 4; return readMap(l); }
        default:
          throw new Error('Unsupported MessagePack type: 0x' + type.toString(16));
      }
    }

    return readValue();
  }

  function decryptBytes(bytes) {
    const keys = getAesKeys();
    const cipherParams = global.CryptoJS.lib.CipherParams.create({
      ciphertext: uint8ArrayToWordArray(bytes)
    });
    const decrypted = global.CryptoJS.AES.decrypt(cipherParams, keys.key, {
      iv: keys.iv,
      mode: global.CryptoJS.mode.CBC,
      padding: global.CryptoJS.pad.Pkcs7
    });
    const plain = wordArrayToUint8Array(decrypted);
    return decodeMsgpackSafe(plain);
  }

  function decodeResponse(res) {
    if (!res || !res.body || !res.body.length) return null;
    const contentType = getHeader(res.headers, 'content-type').toLowerCase();
    if (contentType.indexOf('octet-stream') >= 0) {
      try {
        return decryptBytes(res.body);
      } catch (e) {
        // Some error responses use octet-stream but contain a plain JSON
        // error (not an encrypted MessagePack payload).
      }
    }
    const text = new TextDecoder('utf-8').decode(res.body);
    const parsed = safeJsonParse(text, null);
    return parsed !== null ? parsed : text;
  }

  function apiErrorFrom(res, action) {
    let data = null;
    try {
      data = decodeResponse(res);
    } catch (e) {}
    let code = '';
    let message = '';
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      code = data.errorCode || '';
      message = data.errorMessage || data.message || '';
      if (!code && !message) {
        try {
          message = JSON.stringify(data).substring(0, 300);
        } catch (e) {}
      }
    } else if (typeof data === 'string' && data) {
      message = data.substring(0, 300);
    }
    let text = action + '失败 (HTTP ' + res.status;
    if (code) text += ', ' + code;
    text += ')';
    if (message) text += '：' + message;
    const errType = getHeader(res.headers, 'x-amzn-errortype');
    if (errType) text += ' [type: ' + errType + ']';
    if (res.status === 426) {
      text += '（可能需要在协议参数中更新版本号、Hash 或数据版本）';
    }
    const error = new Error(text);
    error.httpStatus = res.status;
    error.errorCode = code;
    error.apiMessage = message;
    error.data = data;
    return error;
  }

  function isSuccess(res) {
    return res.status >= 200 && res.status < 300;
  }

  function decodeJwtPayload(token) {
    try {
      const parts = String(token || '').split('.');
      if (parts.length < 2) return null;
      let payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      payload += '='.repeat((4 - (payload.length % 4)) % 4);
      const json = new TextDecoder('utf-8').decode(base64ToBytes(payload));
      const safeJson = json.replace(/([:\[,]\s*)(-?\d{16,})(?=\s*[,}\]])/g, '$1"$2"');
      return JSON.parse(safeJson);
    } catch (e) {
      return null;
    }
  }

  function base64UrlFromWordArray(wordArray) {
    return global.CryptoJS.enc.Base64.stringify(wordArray)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
  }

  function createInheritVerifyToken(transferId, password) {
    if (!global.CryptoJS) throw new Error('加密库未加载，请重新打开 App');
    const header = { typ: 'JWT', alg: 'HS256' };
    const payload = { inheritId: transferId, password: password };
    const headerPart = base64UrlFromWordArray(
      global.CryptoJS.enc.Utf8.parse(JSON.stringify(header))
    );
    const payloadPart = base64UrlFromWordArray(
      global.CryptoJS.enc.Utf8.parse(JSON.stringify(payload))
    );
    const signingInput = headerPart + '.' + payloadPart;
    const signature = global.CryptoJS.HmacSHA256(
      signingInput,
      global.CryptoJS.enc.Utf8.parse(currentConfig.inheritKey)
    );
    return signingInput + '.' + base64UrlFromWordArray(signature);
  }

  function createCredentialJwt(credentialToken, secret) {
    if (!global.CryptoJS) return null;
    try {
      const claims = decodeJwtPayload(credentialToken);
      if (!claims || !claims.credential || !claims.userId) return null;
      const header = { typ: 'JWT', alg: 'HS256' };
      const payload = {
        credential: String(claims.credential),
        userId: String(claims.userId)
      };
      const headerPart = base64UrlFromWordArray(
        global.CryptoJS.enc.Utf8.parse(JSON.stringify(header))
      );
      const payloadPart = base64UrlFromWordArray(
        global.CryptoJS.enc.Utf8.parse(JSON.stringify(payload))
      );
      const signingInput = headerPart + '.' + payloadPart;
      const signature = global.CryptoJS.HmacSHA256(
        signingInput,
        global.CryptoJS.enc.Utf8.parse(secret || CREDENTIAL_JWT_KEYS[0].value)
      );
      return signingInput + '.' + base64UrlFromWordArray(signature);
    } catch (e) {
      return null;
    }
  }

  function credentialSignatureKey(credentialToken) {
    if (!global.CryptoJS) return '';
    const parts = String(credentialToken || '').split('.');
    if (parts.length !== 3) return '';
    const signingInput = parts[0] + '.' + parts[1];
    for (let i = 0; i < CREDENTIAL_JWT_KEYS.length; i++) {
      const item = CREDENTIAL_JWT_KEYS[i];
      try {
        const signature = global.CryptoJS.HmacSHA256(
          signingInput,
          global.CryptoJS.enc.Utf8.parse(item.value)
        );
        if (base64UrlFromWordArray(signature) === parts[2]) return item.name;
      } catch (e) {}
    }
    return '';
  }

  function credentialUserId(credentialToken) {
    const claims = decodeJwtPayload(credentialToken);
    if (!claims) return '';
    return String(claims.userId || claims.user_id || '');
  }

  function loadSavedLogin() {
    const login = loadJson(LOGIN_KEY, null);
    if (!login || !login.credential || !login.userId) return null;
    return login;
  }

  function saveSavedLogin(login) {
    saveJson(LOGIN_KEY, login);
  }

  function getSavedLoginInfo() {
    const login = loadSavedLogin();
    if (!login) return null;
    return {
      userId: String(login.userId),
      name: login.name || '',
      rank: Number(login.rank) || 0
    };
  }

  function clearSavedLogin() {
    removeKey(LOGIN_KEY);
    removeKey(GUEST_KEY);
    session.sessionToken = '';
  }

  function loadGuest() {
    const guest = loadJson(GUEST_KEY, null);
    if (!guest || !guest.credential || !guest.userId) return null;
    return guest;
  }

  function saveGuest(guest) {
    saveJson(GUEST_KEY, guest);
  }

  function clearGuest() {
    removeKey(GUEST_KEY);
  }

  async function registerGuest(onStatus) {
    report(onStatus, '服务器要求先建立会话，正在注册访客账号…');
    const body = encryptMsgpack({
      platform: 'Android',
      deviceModel: DEVICE_MODEL,
      operatingSystem: ANDROID_OS
    });
    const res = await apiRequest('POST', '/user', { bodyBytes: body, onStatus: onStatus });
    if (!isSuccess(res)) throw apiErrorFrom(res, '注册访客账号');
    const data = decodeResponse(res);
    if (!data || typeof data !== 'object') throw new Error('注册访客账号返回数据格式异常');
    const credential = data.credential;
    const claimUserId = credentialUserId(credential);
    const regUserId =
      data.userRegistration && data.userRegistration.userId
        ? String(data.userRegistration.userId)
        : '';
    const userId = claimUserId || regUserId;
    if (!credential || !userId) throw new Error('注册访客账号没有返回 credential/userId');
    return { credential: credential, userId: String(userId) };
  }

  function finishAuthResponse(res) {
    const data = decodeResponse(res);
    if (!data || typeof data !== 'object') throw new Error('登录响应格式异常');
    if (data.sessionToken) session.sessionToken = data.sessionToken;
    if (!session.sessionToken) {
      const headerToken = getHeader(res.headers, 'x-session-token');
      if (headerToken) session.sessionToken = headerToken;
    }
    if (!session.sessionToken) throw new Error('登录响应没有 sessionToken');
    if (data.deviceId) saveDeviceId(String(data.deviceId));

    const updates = {};
    if (data.appVersion) updates.appVersion = String(data.appVersion);
    if (data.assetVersion) updates.assetVersion = String(data.assetVersion);
    if (data.dataVersion) updates.dataVersion = String(data.dataVersion);
    if (Object.keys(updates).length) {
      // Keep the locally saved protocol values in sync with the server.
      // The app's config panel listens for this event and refreshes its inputs.
      setConfig(updates);
    }
    return data;
  }

  async function authenticate(userId, credential, onStatus, options) {
    report(onStatus, '正在登录账号…');
    options = options || {};
    const mode = options.mode || 'target';
    const previousToken = session.sessionToken;
    const identity = String(userId);
    const basePath = '/user/' + encodeURIComponent(identity) + '/auth';
    const firstPath = basePath;
    const refreshPath = basePath + '?refreshUpdatedResources=False';
    const ignorePath = refreshPath + '&isIgnoreRuleAgreement=true';

    const fallbackCredentialTokens = [];
    const seenFallback = {};
    function addFallbackCredential(token) {
      if (token && token !== credential && !seenFallback[token]) {
        seenFallback[token] = true;
        fallbackCredentialTokens.push(token);
      }
    }
    addFallbackCredential(createCredentialJwt(credential, CREDENTIAL_JWT_KEYS[0].value));
    addFallbackCredential(createCredentialJwt(credential, CREDENTIAL_JWT_KEYS[1].value));
    addFallbackCredential(createCredentialJwt(credential, CREDENTIAL_JWT_KEYS[2].value));

    const installId =
      session.install && session.install.installId
        ? String(session.install.installId)
        : '';
    const deviceCandidates = [];
    function addDevice(value) {
      if (value && deviceCandidates.indexOf(value) < 0) deviceCandidates.push(value);
    }
    if (mode === 'target') {
      if (session.deviceId) addDevice(session.deviceId);
      addDevice(installId);
    } else {
      addDevice(installId);
      if (session.deviceId) addDevice(session.deviceId);
    }

    const tokenModes = previousToken ? [previousToken, ''] : [''];
    const baseAttempts = [];
    const seen = {};
    function addBase(path, body, token) {
      const key = path + '|' + JSON.stringify(body) + '|' + (token ? 't' : 'n');
      if (seen[key]) return;
      seen[key] = true;
      baseAttempts.push({ path: path, body: body, token: token || '' });
    }

    // 1. The smallest request that works in the community clients:
    //    credential only, omitting deviceId/authTriggerType entirely.
    tokenModes.forEach(function (token) {
      addBase(firstPath, { credential: credential }, token);
      addBase(refreshPath, { credential: credential }, token);
      addBase(ignorePath, { credential: credential }, token);
    });

    // 2. Add authTriggerType but no deviceId.
    tokenModes.forEach(function (token) {
      addBase(firstPath, { credential: credential, authTriggerType: 'normal' }, token);
      addBase(refreshPath, { credential: credential, authTriggerType: 'normal' }, token);
    });

    // 3. Add real non-empty deviceId values.  Never send an explicit null.
    deviceCandidates.forEach(function (dev) {
      tokenModes.forEach(function (token) {
        addBase(
          firstPath,
          { credential: credential, deviceId: dev, authTriggerType: 'normal' },
          token
        );
        addBase(
          refreshPath,
          { credential: credential, deviceId: dev, authTriggerType: 'normal' },
          token
        );
        addBase(
          ignorePath,
          { credential: credential, deviceId: dev, authTriggerType: 'normal' },
          token
        );
        addBase(ignorePath, { credential: credential, deviceId: dev }, token);
      });
    });

    const headerProfiles = [
      {
        name: 'minimal',
        omit: [
          'X-Asset-Version',
          'X-Data-Version',
          'X-IF',
          'X-KC',
          'X-AI',
          'X-MA',
          'X-GA'
        ]
      },
      {
        name: 'noVersions',
        omit: ['X-Asset-Version', 'X-Data-Version']
      },
      { name: 'full', omit: [] }
    ];

    const attempts = [];
    baseAttempts.forEach(function (base) {
      headerProfiles.forEach(function (profile) {
        attempts.push({
          path: base.path,
          body: base.body,
          token: base.token,
          omitHeaders: profile.omit
        });
      });
    });

    // Do not truncate this list: the minimal-body and real-deviceId attempts
    // must be reached before any guessed re-signed credential.
    const maxAttempts = attempts.length;
    let lastError = null;
    let totalAttempts = 0;
    for (let i = 0; i < attempts.length; i++) {
      const attempt = attempts[i];
      session.sessionToken = attempt.token;
      const res = await apiRequest('PUT', attempt.path, {
        bodyBytes: encryptMsgpack(attempt.body),
        onStatus: onStatus,
        omitHeaders: attempt.omitHeaders
      });
      totalAttempts++;
      if (isSuccess(res)) return finishAuthResponse(res);
      lastError = apiErrorFrom(res, '登录账号');
      lastError.authFailed = true;
      if (i === 0) {
        report(
          onStatus,
          '登录返回 HTTP ' + res.status + '，正在尝试兼容的登录参数…'
        );
      }
    }

    if (
      lastError &&
      (lastError.httpStatus === 401 || lastError.httpStatus === 403) &&
      fallbackCredentialTokens.length
    ) {
      report(onStatus, '原始 credential 被拒绝，正在尝试备用签名 credential…');
      const fallbackPaths = [firstPath, refreshPath, ignorePath];
      for (let c = 0; c < fallbackCredentialTokens.length; c++) {
        const fallbackCredential = fallbackCredentialTokens[c];
        for (let t = 0; t < tokenModes.length; t++) {
          const sessionToken = tokenModes[t];
          for (let p = 0; p < fallbackPaths.length; p++) {
            for (let h = 0; h < headerProfiles.length; h++) {
              session.sessionToken = sessionToken;
              const res = await apiRequest('PUT', fallbackPaths[p], {
                bodyBytes: encryptMsgpack({ credential: fallbackCredential }),
                onStatus: onStatus,
                omitHeaders: headerProfiles[h].omit
              });
              totalAttempts++;
              if (isSuccess(res)) return finishAuthResponse(res);
              lastError = apiErrorFrom(res, '登录账号');
              lastError.authFailed = true;
            }
          }
        }
      }
    }

    session.sessionToken = '';
    if (lastError) {
      lastError.message += '（已尝试 ' + totalAttempts + ' 种登录参数）';
      throw lastError;
    }
    throw new Error('登录失败');
  }

  async function fetchSuite(userId, onStatus) {
    report(onStatus, '正在读取玩家数据…');
    const res = await apiRequest('GET', '/suite/user/' + encodeURIComponent(userId), {
      onStatus: onStatus
    });
    if (!isSuccess(res)) throw apiErrorFrom(res, '读取玩家数据');
    const data = decodeResponse(res);
    if (!data || typeof data !== 'object') throw new Error('玩家数据格式异常');
    return data;
  }

  async function fetchProfile(userId, onStatus) {
    report(onStatus, '正在读取主页信息…');
    try {
      const res = await apiRequest(
        'GET',
        '/user/' +
          encodeURIComponent(userId) +
          '/' +
          encodeURIComponent(userId) +
          '/profile',
        { onStatus: onStatus }
      );
      if (!isSuccess(res)) return null;
      const data = decodeResponse(res);
      return data && typeof data === 'object' ? data : null;
    } catch (e) {
      // The profile endpoint is an optional home-page enhancement.  The B30
      // result is still usable if it is unavailable.
      return null;
    }
  }

  function buildHomeInfo(profile, suite, results) {
    const prof = profile && typeof profile === 'object' ? profile : {};
    const userProfile = prof.userProfile || suite.userProfile || {};
    const honorSource = Array.isArray(prof.userProfileHonors)
      ? prof.userProfileHonors
      : Array.isArray(suite.userProfileHonors)
      ? suite.userProfileHonors
      : [];
    const honorNames = [];
    const honorMap =
      global.PJSK_HONOR_NAMES && typeof global.PJSK_HONOR_NAMES === 'object'
        ? global.PJSK_HONOR_NAMES
        : {};
    honorSource
      .slice()
      .sort(function (a, b) {
        return (Number(a && a.seq) || 0) - (Number(b && b.seq) || 0);
      })
      .forEach(function (honor) {
        if (!honor) return;
        const id = String(honor.honorId || '');
        const name = id ? honorMap[id] : '';
        if (name && honorNames.indexOf(name) < 0) honorNames.push(name);
      });

    const characterSource = Array.isArray(prof.userCharacters)
      ? prof.userCharacters
      : Array.isArray(suite.userCharacters)
      ? suite.userCharacters
      : [];
    const charMap =
      global.PJSK_CHARACTER_NAMES && typeof global.PJSK_CHARACTER_NAMES === 'object'
        ? global.PJSK_CHARACTER_NAMES
        : {};
    const characters = characterSource
      .map(function (c) {
        if (!c) return null;
        const id = Number(c.characterId);
        return {
          id: id,
          name: charMap[String(id)] || '',
          rank: Number(c.characterRank) || 0
        };
      })
      .filter(function (c) {
        return c && c.rank > 0;
      });
    let mikuRank = 0;
    for (let i = 0; i < characters.length; i++) {
      if (characters[i].id === 21) mikuRank = characters[i].rank;
    }
    const highestCharacter = characters
      .slice()
      .sort(function (a, b) {
        return b.rank - a.rank;
      })[0] || null;

    const stagesSource = Array.isArray(prof.userChallengeLiveSoloStages)
      ? prof.userChallengeLiveSoloStages
      : Array.isArray(suite.userChallengeLiveSoloStages)
      ? suite.userChallengeLiveSoloStages
      : [];
    let challengeRank = 0;
    for (let i = 0; i < stagesSource.length; i++) {
      const stage = stagesSource[i];
      if (!stage) continue;
      if (Number(stage.characterId) === 21) {
        challengeRank = Number(stage.rank) || 0;
      }
    }

    let totalPower = 0;
    if (prof.totalPower && typeof prof.totalPower === 'object') {
      totalPower = Number(prof.totalPower.totalPower) || 0;
    }

    let fc = 0;
    let ap = 0;
    const clearCounts = Array.isArray(prof.userMusicDifficultyClearCount)
      ? prof.userMusicDifficultyClearCount
      : [];
    if (clearCounts.length) {
      clearCounts.forEach(function (item) {
        if (!item) return;
        fc += Number(item.fullCombo) || 0;
        ap += Number(item.allPerfect) || 0;
      });
    } else {
      results.forEach(function (item) {
        if (!item) return;
        if (item.fullComboFlg || item.fullPerfectFlg) fc++;
        if (item.fullPerfectFlg) ap++;
      });
    }

    return {
      bio: String(userProfile.word || ''),
      honors: honorNames.slice(0, 3),
      totalPower: totalPower,
      mikuRank: mikuRank,
      mikuName: charMap['21'] || '初音ミク',
      highestCharacter: highestCharacter,
      challengeRank: challengeRank,
      fc: fc,
      ap: ap,
      cardCount: Array.isArray(prof.userCards) ? prof.userCards.length : 0,
      deckName: prof.userDeck && prof.userDeck.name ? String(prof.userDeck.name) : ''
    };
  }

  function buildResult(suite, fallbackUserId, profile) {
    const charts =
      global.PJSK_CHART_DATA && typeof global.PJSK_CHART_DATA === 'object'
        ? global.PJSK_CHART_DATA
        : {};
    const profileUser = profile && profile.user ? profile.user : null;
    const gamedata = suite.userGamedata || suite.user || {};
    const results = Array.isArray(suite.userMusicResults) ? suite.userMusicResults : [];

    const diffNames = {
      expert: 'Expert',
      master: 'Master',
      append: 'Append'
    };

    const best = new Map();
    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      if (!result) continue;
      const playResult = String(result.playResult || '').toLowerCase();
      const isAllPerfect =
        result.fullPerfectFlg === true || playResult === 'full_perfect';
      const isFullCombo =
        result.fullComboFlg === true ||
        playResult === 'full_combo' ||
        isAllPerfect;
      if (!isFullCombo) continue;
      const diffKey = String(result.musicDifficultyType || '').toLowerCase();
      if (!diffNames[diffKey]) continue;
      const key = String(result.musicId) + ':' + diffKey;
      const chart = charts[key];
      if (!chart) continue;
      const item = {
        musicId: Number(result.musicId) || 0,
        title: String(chart[0]),
        diff: diffNames[diffKey],
        lv: Number(chart[2]) || 33,
        constant: Number(chart[1]) || 33.5,
        clear: isAllPerfect ? 'AP' : 'FC'
      };
      const prev = best.get(key);
      if (!prev || (item.clear === 'AP' && prev.clear !== 'AP')) {
        best.set(key, item);
      }
    }

    return {
      name: String(
        (profileUser && profileUser.name) || gamedata.name || 'Player'
      ),
      uid: String(
        (profileUser && profileUser.userId) || gamedata.userId || fallbackUserId || ''
      ),
      rank: Number((profileUser && profileUser.rank) || gamedata.rank) || 1,
      songs: Array.from(best.values()),
      home: buildHomeInfo(profile, suite, results)
    };
  }

  async function queryWithCredential(credential, userId, onStatus, saveLogin) {
    const claimUserId = credentialUserId(credential);
    const effectiveUserId = claimUserId || String(userId || '');
    if (userId && claimUserId && String(userId) !== claimUserId) {
      report(onStatus, '已根据 credential 修正账号 ID：' + claimUserId);
    }
    const targetSignatureKey = credentialSignatureKey(credential);
    if (targetSignatureKey) {
      report(onStatus, 'credential 签名匹配：' + targetSignatureKey);
    }
    function withSignatureInfo(message) {
      return (
        message +
        ' 〔目标 credential 签名：' +
        (targetSignatureKey || '未知') +
        '；访客 credential 签名：' +
        (session._lastGuestSignatureKey || '未建立') +
        '〕'
      );
    }

    const initialMode = session.sessionToken ? 'target' : 'quick';
    try {
      await authenticate(effectiveUserId, credential, onStatus, {
        mode: initialMode
      });
    } catch (error) {
      if (error && error.authFailed) {
        report(onStatus, '登录失败，正在建立新的访客会话后重试…');
        try {
          await ensureGuestSession(onStatus);
        } catch (guestError) {
          if (guestError && guestError.authFailed) {
            guestError.message = '临时访客会话创建失败：' + guestError.message;
          }
          if (guestError && typeof guestError === 'object') {
            guestError.message = withSignatureInfo(guestError.message);
            guestError.guestFailed = true;
          }
          throw guestError;
        }
        try {
          await authenticate(effectiveUserId, credential, onStatus, {
            mode: 'target'
          });
        } catch (targetError) {
          if (targetError && targetError.authFailed) {
            targetError.message =
              '临时访客会话已建立，但目标账号登录仍失败：' + targetError.message;
          }
          if (targetError && typeof targetError === 'object') {
            targetError.message = withSignatureInfo(targetError.message);
          }
          throw targetError;
        }
      } else {
        if (error && typeof error === 'object') {
          error.message = withSignatureInfo(error.message);
        }
        throw error;
      }
    }

    clearGuest();
    const suite = await fetchSuite(effectiveUserId, onStatus);
    let profile = null;
    try {
      profile = await fetchProfile(effectiveUserId, onStatus);
    } catch (e) {
      profile = null;
    }
    const result = buildResult(suite, effectiveUserId, profile);
    if (saveLogin) {
      saveSavedLogin({
        credential: credential,
        userId: result.uid || effectiveUserId,
        name: result.name,
        rank: result.rank
      });
    }
    return result;
  }

  async function ensureGuestSession(onStatus) {
    const cached = loadGuest();
    if (cached) {
      try {
        session._lastGuestSignatureKey = credentialSignatureKey(cached.credential);
        report(
          onStatus,
          '访客 credential 签名匹配：' +
            (session._lastGuestSignatureKey || '未知')
        );
        await authenticate(cached.userId, cached.credential, onStatus, {
          mode: 'guest'
        });
        return cached;
      } catch (e) {
        clearGuest();
      }
    }
    const registered = await registerGuest(onStatus);
    session._lastGuestSignatureKey = credentialSignatureKey(registered.credential);
    report(
      onStatus,
      '访客 credential 签名匹配：' +
        (session._lastGuestSignatureKey || '未知')
    );
    await authenticate(registered.userId, registered.credential, onStatus, {
      mode: 'guest'
    });
    saveGuest(registered);
    return registered;
  }

  async function queryByTransferCode(transferId, password, onStatus) {
    if (!isCapacitorNative()) throw new Error('当前不在 Android APK 环境，无法直连。');
    if (!transferId || !password) throw new Error('请先填写继承码 ID 和密码');
    if (!getNativePlugin()) throw new Error('原生网络插件未加载，请重新安装 APK。');

    report(onStatus, '正在连接日服接口…');
    session.sessionToken = '';
    await refreshCookie();

    const verifyToken = createInheritVerifyToken(transferId, password);
    const emptyBody = encryptEmptyRequest();
    const path =
      '/inherit/user/' +
      encodeURIComponent(transferId) +
      '?isExecuteInherit=True';
    const extraHeaders = { 'X-Inherit-Id-Verify-Token': verifyToken };

    let res = await apiRequest('POST', path, {
      bodyBytes: emptyBody,
      headers: extraHeaders,
      onStatus: onStatus
    });
    let data = decodeResponse(res);

    if (!isSuccess(res)) {
      const isSessionError =
        (res.status === 401 || res.status === 403) &&
        data &&
        typeof data === 'object' &&
        String(data.errorCode || '').toLowerCase().indexOf('session') >= 0;

      if (isSessionError) {
        await ensureGuestSession(onStatus);
        report(onStatus, '正在使用访客会话验证继承码…');
        res = await apiRequest('POST', path, {
          bodyBytes: emptyBody,
          headers: extraHeaders,
          onStatus: onStatus
        });
        data = decodeResponse(res);
        if (!isSuccess(res)) throw apiErrorFrom(res, '验证继承码');
      } else {
        throw apiErrorFrom(res, '验证继承码');
      }
    }

    if (!data || typeof data !== 'object') throw new Error('继承码响应格式异常');
    const credential = data.credential;
    if (!credential) throw new Error('继承成功但没有返回 credential');

    const gamedata = data.afterUserGamedata || data.beforeUserGamedata || {};
    let userId = gamedata.userId;
    const claims = decodeJwtPayload(credential);
    if (claims) {
      const claimUserId = claims.userId || claims.user_id;
      if (claimUserId) userId = claimUserId;
    }
    if (!userId) throw new Error('继承成功但没有解析到 userId');

    // The transfer code is one-time.  Save the new credential immediately,
    // before the follow-up login/network requests, so it cannot be lost if
    // one of those calls fails.
    saveSavedLogin({
      credential: credential,
      userId: String(userId),
      name: String(gamedata.name || ''),
      rank: Number(gamedata.rank) || 0
    });
    clearGuest();

    report(onStatus, '继承码验证成功，正在读取玩家数据…');
    try {
      return await queryWithCredential(credential, String(userId), onStatus, true);
    } catch (error) {
      // The one-time inherit code has already been consumed.  Tell the UI so
      // it can clear the now-useless code and rely on the saved credential.
      if (error && typeof error === 'object') error.loginSaved = true;
      throw error;
    }
  }

  async function queryBySavedLogin(onStatus) {
    const login = loadSavedLogin();
    if (!login) throw new Error('本机还没有保存登录，请先使用继承码登录');
    try {
      return await queryWithCredential(login.credential, login.userId, onStatus, true);
    } catch (e) {
      if (
        e &&
        e.authFailed &&
        !e.guestFailed &&
        (e.httpStatus === 401 || e.httpStatus === 403)
      ) {
        // Keep the credential.  A 401/403 from the auth endpoint can also mean
        // that the device/session combination is rejected; clearing it here
        // would destroy the only copy of the account credential.
        const error = new Error(
          '服务器拒绝了这个已保存的登录（HTTP ' +
            e.httpStatus +
            '），但登录仍保留在本机；请不要清除，可重试或换用新的继承码（' +
            (e.message || '') +
            '）'
        );
        error.savedLoginInvalid = true;
        throw error;
      }
      throw e;
    }
  }

  global.PjskNativeClient = {
    isCapacitorNative: isCapacitorNative,
    getConfig: getConfig,
    setConfig: setConfig,
    queryByTransferCode: queryByTransferCode,
    queryBySavedLogin: queryBySavedLogin,
    hasSavedLogin: function () {
      return !!loadSavedLogin();
    },
    getSavedLoginInfo: getSavedLoginInfo,
    clearSavedLogin: clearSavedLogin
  };
})(window);
