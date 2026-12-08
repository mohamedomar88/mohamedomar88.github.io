'use strict';

// القدس للزجاج: نسخة عمل محفوظة على الجهاز بعد أول فتح، مع مزامنة حية للبيانات.
var CACHE = 'quds-shell-2026-12-08T15:36:04Z';
var DATA_CACHE = 'quds-data-v1';
var CORE = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.png',
  '/audio/notification.mp3',
  '/audio/ringtone.mp3',
  '/install.html',
  '/icons/Icon-180.png',
  '/icons/Icon-192.png',
  '/icons/Icon-512.png',
  '/main.dart.js',
  '/flutter.js',
  '/flutter_bootstrap.js'
];
// هذه الملفات لا تُقدَّم من الذاكرة أبداً: العنوان والنسخة والبيانات يجب أن تكون حية.
var LIVE = ['/config.json', '/version.json'];

self.addEventListener('install', function (event) {
  event.waitUntil(
    (async function () {
      var cache = await caches.open(CACHE);
      // فشل ملف واحد لا يمنع تثبيت بقية النسخة المحفوظة.
      for (var i = 0; i < CORE.length; i++) {
        try { await cache.add(CORE[i], { cache: 'reload' }); } catch (e) {}
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    (async function () {
      var keys = await caches.keys();
      var hadOldShell = false;
      for (var i = 0; i < keys.length; i++) {
        var staleShell = keys[i].indexOf('quds-shell-') === 0 && keys[i] !== CACHE;
        var oldData = keys[i].indexOf('quds-data-v') === 0 && keys[i] !== DATA_CACHE;
        if (staleShell) hadOldShell = true;
        if (staleShell || oldData) await caches.delete(keys[i]);
      }
      await self.clients.claim();
      // عند استبدال نسخة قديمة، نعيد تحميل النوافذ المفتوحة مرة واحدة
      // حتى لا يبقى الموظف على واجهة قديمة بعد النشر.
      if (hadOldShell) {
        var windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (var j = 0; j < windows.length; j++) {
          try { await windows[j].navigate(windows[j].url); } catch (e) {}
        }
      }
    })()
  );
});

self.addEventListener('message', function (event) {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data.type === 'CLEAR_DATA') caches.delete(DATA_CACHE);
});

// الصفحات تُجلب من الشبكة أولاً فعلياً حتى تصل أحدث نسخة فوراً؛
// لا نعرض نسخة محفوظة إلا عند انقطاع الاتصال.
async function networkFirst(request, fallback, event) {
  var cache = await caches.open(CACHE);
  try {
    var response = await fetch(request);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch (e) {
    var cached = await cache.match(request) || await cache.match(fallback);
    if (cached) return cached;
    return new Response('لا يوجد اتصال، ولم تُحفظ نسخة من هذه الصفحة بعد.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

// آخر بيانات مقروءة تبقى متاحة على الجوال عند انقطاع الشبكة.
// لا نخزّن الدخول ولا كلمات المرور ولا تنزيل المرفقات.
function isCacheableApi(path) {
  if (path.indexOf('/api/') !== 0) return false;
  if (path.indexOf('/auth/') !== -1) return false;
  if (path.indexOf('/password') !== -1) return false;
  if (path.indexOf('/download') !== -1) return false;
  return true;
}

// بيانات كل مستخدم تُحفظ بمفتاح منفصل، حتى لو استخدم جهاز واحد أكثر من حساب.
// لا تُحفظ كلمة المرور نفسها، بل بصمة قصيرة لرمز الدخول.
function tokenFingerprint(token) {
  var h = 2166136261;
  for (var i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function apiCacheKey(request) {
  var token = request.headers.get('authorization') || 'anon';
  var url = new URL(request.url);
  url.searchParams.set('__quds_user', tokenFingerprint(token));
  return new Request(url.toString(), { method: 'GET' });
}

async function apiNetworkFirst(request) {
  var cache = await caches.open(DATA_CACHE);
  var key = apiCacheKey(request);
  try {
    var response = await fetch(request);
    if (response && response.ok) cache.put(key, response.clone());
    return response;
  } catch (e) {
    var cached = await cache.match(key);
    if (cached) {
      var headers = new Headers(cached.headers);
      headers.set('X-Quds-Offline', '1');
      return new Response(cached.body, { status: 200, headers: headers });
    }
    return new Response(JSON.stringify({ message: 'لا يوجد اتصال، ولم تُحفظ هذه البيانات على الجوال بعد.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
}

// ملفات التطبيق (main.dart.js وغيرها) تُقدَّم من الذاكرة فوراً ثم تُحدَّث في
// الخلفية. هذا يمنع انتظار حزمة 4 ميغابايت في كل فتح للتطبيق.
async function shellFirst(request, event) {
  var cache = await caches.open(CACHE);
  var cached = await cache.match(request);
  var updating = fetch(request).then(function (response) {
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  }).catch(function () { return cached; });
  if (cached) {
    event.waitUntil(updating);
    return cached;
  }
  return await updating || new Response('لا يوجد اتصال، ولم تُحفظ نسخة من هذا الملف بعد.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  var path = url.pathname;
  if (isCacheableApi(path)) {
    event.respondWith(apiNetworkFirst(request));
    return;
  }
  if (path.indexOf('/api/') === 0 || LIVE.indexOf(path) !== -1) return;
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, '/index.html', event));
    return;
  }
  event.respondWith(shellFirst(request, event));
});

// إشعارات الدفع الفورية (الرسائل الجماعية / رسائل المحادثة).
self.addEventListener('push', function (event) {
  var payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch (e) { payload = {}; }
  var title = payload.title || 'القدس للزجاج';
  var isCall = String(payload.tag || '').indexOf('call-') === 0;
  var sound = isCall ? '/audio/ringtone.mp3' : '/audio/notification.mp3';
  var room = String(payload.room || (isCall ? payload.tag : '') || '');
  var callType = payload.callType === 'video' ? 'video' : 'audio';
  var targetUrl = payload.url || '/';
  if (isCall && targetUrl.indexOf('join=') === -1) {
    targetUrl += (targetUrl.indexOf('?') === -1 ? '?' : '&') +
      'join=1&type=' + callType;
  }
  var options = {
    body: payload.body || '',
    tag: payload.tag || 'quds-notification',
    icon: '/icons/Icon-192.png',
    badge: '/icons/Icon-180.png',
    dir: 'rtl',
    lang: 'ar',
    requireInteraction: isCall,
    renotify: isCall,
    vibrate: isCall ? [400, 200, 400, 200, 400] : [180, 90, 180],
    sound: sound,
    silent: false,
    data: { url: targetUrl, room: room, callType: callType }
  };
  if (isCall) {
    options.actions = [{ action: 'join', title: 'انضمام' }];
  }
  event.waitUntil(
    (async function () {
      // إن كانت الصفحة مفتوحة نُشغّل النغمة داخلها؛ معظم متصفحات الجوال
      // تشغّل صوت الإشعار الافتراضي للنظام عندما يكون التطبيق مغلقاً.
      try {
        var clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        clients.forEach(function (client) {
          client.postMessage({ type: 'quds-notification-sound', sound: sound });
        });
      } catch (e) {}
      try {
        await self.registration.showNotification(title, options);
      } catch (e) {
        // بعض المتصفحات (خصوصاً iOS) ترفض خيارات مثل actions/vibrate؛
        // نعيد المحاولة بأقل خيارات مدعومة عموماً حتى يظهر التنبيه دائماً.
        await self.registration.showNotification(title, {
          body: payload.body || '',
          tag: payload.tag || 'quds-notification',
          icon: '/icons/Icon-192.png',
          badge: '/icons/Icon-180.png',
          dir: 'rtl',
          lang: 'ar',
          silent: false,
          requireInteraction: isCall,
          vibrate: isCall ? [400, 200, 400, 200, 400] : [180, 90, 180],
          data: { url: targetUrl, room: room, callType: callType }
        });
      }
      // شارة على أيقونة التطبيق المثبت: تزيد بواحد مع كل دفع وارد.
      // العدد الدقيق من الخادم يصححها عند فتح التطبيق.
      try {
        if (typeof navigator.setAppBadge === 'function') await navigator.setAppBadge();
      } catch (e) {}
    })()
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var data = event.notification.data || {};
  var url = data.url || '/';
  event.waitUntil(
    (async function () {
      var clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      var navigated = false;
      clients.forEach(function (client) {
        client.postMessage({ type: 'quds-call-joined' });
        // المكالمة تُفتح داخل التطبيق نفسه، لا في تطبيق/تبويب خارجي.
        if (data.room) {
          client.postMessage({ type: 'quds-navigate', url: url });
          navigated = true;
        }
      });
      if (navigated) return;
      for (var i = 0; i < clients.length; i++) {
        if (clients[i].url.indexOf(url) !== -1) return clients[i].focus();
      }
      await self.clients.openWindow(url);
    })()
  );
});
