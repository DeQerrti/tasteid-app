// ══════════════════════════════════════════════
//  UTILS – то, что нужно вообще всем страницам
//  Подключать ПЕРВЫМ, до config.js и до кода страниц.
//  Ни от чего не зависит.
// ══════════════════════════════════════════════

// ── Экранирование HTML ─────────────────────────
// Одинарная кавычка экранируется наравне с двойной. Это важно:
// значения подставляются не только в атрибуты с двойными кавычками,
// но и внутрь одинарных – тогда ' позволяет вырваться из значения.
// Раньше эта функция была скопирована в пяти файлах, и правка в одном
// из них не долетала до остальных – теперь она здесь одна.
function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ── Журнал ошибок ──────────────────────────────
// Ошибки страницы – в журнал приложения (errors.log, см. logError в
// electron/main.js), а не только в консоль, которой человек не видит. На
// телефоне и в браузере такого маршрута нет – запрос тихо не удастся.
// Не больше 20 за запуск: одна ошибка в цикле не должна забить журнал.
let errorReportsLeft = 20;
function reportPageError(message, where, stack) {
  if (errorReportsLeft-- <= 0) return;
  fetch("/api/app/log-error", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: String(message || "").slice(0, 1000),
      where: String(where || location.hash || "").slice(0, 300),
      stack: String(stack || "").slice(0, 3000),
    }),
  }).catch(() => {});
}
window.addEventListener("error", (e) => {
  reportPageError(e.message, `${e.filename || ""}:${e.lineno || ""}`, e.error?.stack);
});
window.addEventListener("unhandledrejection", (e) => {
  reportPageError(e.reason?.message || e.reason, "promise", e.reason?.stack);
});

// Запрос к внешнему сервису (AniList, Шикимори, TMDB, Open Library…) с
// пределом по времени. У fetch() своего нет: на «полуживой» сети поиск
// тайтла висел с надписью «Ищем…» бесконечно, а импорт – на полпути.
// Заодно понятный текст вместо «Failed to fetch» / «AbortError».
async function fetchExternal(url, init = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (e) {
    if (e?.name === "AbortError") {
      throw new Error(i18n("Сервис долго не отвечает – проверьте интернет и попробуйте ещё раз."));
    }
    throw new Error(i18n("Нет соединения с сервисом – проверьте интернет и попробуйте ещё раз."));
  } finally {
    clearTimeout(timer);
  }
}

// Запрос к API Шикимори через программу, а не из окна: так он уходит с
// User-Agent зарегистрированного приложения TasteID, как просят правила
// Шикимори (shikimoriGet в core/api.js). path – «/api/…?…». Возвращает
// обычный Response – вызывающему коду всё равно, откуда он пришёл.
async function shikimoriFetch(path) {
  const res = await fetchExternal("/api/shikimori", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || i18n("Нет соединения с сервисом – проверьте интернет и попробуйте ещё раз."));
  }
  return new Response(data.text, {
    status: data.status,
    headers: { "Content-Type": "application/json" },
  });
}

// Название тега для показа. Встроенные теги хранятся в отзывах русскими
// строками (это их ключ: по нему тег находят, считают, фильтруют), а
// переводы для них лежат в i18n-en.js – раньше их никто не применял, и в
// английском интерфейсе все 80 встроенных тегов оставались русскими.
// Показываем перевод, храним по-прежнему ключ. Свой тег человека
// перевода не имеет – i18n вернёт его как есть.
function tagLabel(tag) {
  return i18n(String(tag ?? ""));
}

// Значение как аргумент функции внутри onclick="…" / onchange="…".
// esc() здесь НЕ защищает: браузер раскодирует &#39; обратно в ' ДО того,
// как выполнить код атрибута, – и onclick="f(${jsArg(x)})" с тегом
// «Rock'n'roll» ломал клик, а со специально составленным (из чужой
// резервной копии или синхронизации) выполнял чужой код. JSON.stringify
// даёт настоящую строку JS со своими экранами, esc поверх – чтобы она
// не вырвалась из самого атрибута. Писать без кавычек вокруг:
// onclick="f(${jsArg(x)})".
function jsArg(value) {
  return esc(JSON.stringify(String(value ?? "")));
}

// ── Даты без сдвига на часовой пояс ────────────
// Даты в отзывах – просто «ГГГГ-ММ-ДД», без времени. Две грабли:
//
//   new Date().toISOString().slice(0, 10) – это сегодня ПО ГРИНВИЧУ. В
//   Москве с полуночи до трёх ночи там ещё вчера, и новый отзыв получал
//   вчерашнюю дату. todayLocalISO() берёт число по часам устройства.
//
//   new Date("2026-10-28") – полночь ПО ГРИНВИЧУ. К западу от него это
//   ещё 27-е по местному времени, и на карточке показывался предыдущий
//   день (а 1 января уезжало в прошлый год архива). parseLocalDate()
//   читает такую строку как местную полночь; всё остальное – как было.
function todayLocalISO() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function parseLocalDate(str) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str ?? ""));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(str);
}

// ── Отрезки просмотра ──────────────────────────
// Посмотрел 5 дней, бросил на полгода, досмотрел за 3 – это 8 дней, а не
// 180 (owner, ноябрь 2026). Такие записи хранят r.periods: [{start, end}]
// по порядку; поле есть, только когда отрезков больше одного. date_start и
// date_end при этом остаются – первое начало и последний конец, – поэтому
// карточки, год в «Отзывах», статистика, цели и экспорт работают как
// раньше и о periods не знают. У незавершённой записи у последнего
// отрезка конца нет – он идёт сейчас.

// Текст, по которому ищут запись («Отзывы», «Статусы»): название и
// оригинальные названия из базы тайтлов (alt_titles, см. js/alt-titles.js) –
// «Frieren» находит «Фрирен».
function reviewSearchText(r) {
  return [r?.title, ...(r?.alt_titles?.names || [])].filter(Boolean).join("\n");
}

// Дней в отрезке, оба края включительно: 9→10 ноября – 2 дня.
function datesSpanDays(a, b) {
  return Math.round((parseLocalDate(b) - parseLocalDate(a)) / 86400000) + 1;
}

// Отрезки записи или null, если он один (обычные «Начато»/«Завершено»).
function reviewPeriods(r) {
  const p = Array.isArray(r?.periods) ? r.periods.filter((x) => x && x.start) : [];
  return p.length > 1 ? p : null;
}

// Сколько дней шёл просмотр – сумма отрезков, без перерывов. null, если
// посчитать не из чего (нет одной из дат).
function reviewActiveDays(r) {
  const p = reviewPeriods(r);
  if (p) {
    const done = p.filter((x) => x.end);
    return done.length ? done.reduce((sum, x) => sum + datesSpanDays(x.start, x.end), 0) : null;
  }
  return r?.date_start && r?.date_end ? datesSpanDays(r.date_start, r.date_end) : null;
}

// ── Приложение или обычный браузер ─────────────
// В этом репозитории – только приложение (Electron/мобилка), сайта
// tasteid.ru здесь нет и никогда не будет: /api/app/info отвечает
// всегда, любой сервер тут – это core/api.js, поднятый из electron/
// или mobile/. isAppContext() был нужен, когда один и тот же фронтенд
// шёл и на сайт (там адреса не отвечали, ветка «сайт» была живой), и
// в приложение – теперь ветка всегда одна, спрашивать нечего.

// ── Резервные картинки без inline-обработчиков ─
//
// Было: onerror="imgFallback(this, '<url из данных>', '<заглушка>')" –
// то есть данные попадали прямо в исполняемый код атрибута. Стоило
// одинарной кавычке просочиться в URL, и остаток значения выполнялся
// как JS. Теперь URL едут в обычных data-атрибутах (данные остаются
// данными), а реакцию на сбой загрузки вешает один слушатель на весь
// документ. Заодно это снимает необходимость в 'unsafe-inline' для
// картинок и переживает любую перерисовку innerHTML.
//
// Разметка: <img src="…" data-fallback="…" data-placeholder="…">
// data-fallback можно не указывать – тогда сразу берётся заглушка.
//
// Событие error на <img> не всплывает, поэтому слушаем на фазе
// перехвата (третий аргумент true) – иначе до document оно не дойдёт.
document.addEventListener(
  "error",
  (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;

    const fallback = img.dataset.fallback;
    const placeholder = img.dataset.placeholder;

    // data-tried не даёт зациклиться, если резервная копия тоже битая
    if (fallback && !img.dataset.tried) {
      img.dataset.tried = "1";
      img.src = fallback;
      return;
    }
    if (placeholder && img.src !== placeholder) {
      img.dataset.tried = "1";
      img.src = placeholder;
      return;
    }
    // Ни копии, ни заглушки – прячем битую иконку, а не показываем её
    if (img.dataset.hideOnError !== undefined) img.style.display = "none";
  },
  true
);

// ── Удаление заброшенного файла обложки/картинки ────
// Общее для add.js, chars-edit.js и favorites-edit.js: вставка новой
// ссылки поверх старой (или прямая загрузка файла взамен ссылки)
// раньше создавала новый файл в covers/covers-backup, а старый
// оставался лежать на диске вечно, никем больше не используемый.
// Каждый из трёх файлов сам решает, когда его звать (см.
// discardScratchCoverBackup в add.js и её аналоги) – здесь только сам
// запрос на удаление, не привязанный к конкретной форме.
async function deleteMediaFile(relPath) {
  if (!relPath) return;
  // Раньше ошибка сервера (папка/файл заняты, сбой shell.trashItem –
  // такое реально случается на некоторых путях с кириллицей, см. её же
  // разбор в CLAUDE.md) тут молча проглатывалась: res.ok не
  // проверялся вовсе, и вызывающий код (галерея, поиск осиротевших
  // обложек) считал файл удалённым, хотя он оставался на диске без
  // единого следа неудачи. Сеть недоступна – это правда «не страшно»
  // (файл просто остаётся, как раньше), а вот ответ сервера с ошибкой –
  // нет, его нужно поднять наверх, чтобы кто-то это увидел.
  const res = await fetch("/api/delete-media", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: relPath }),
  }).catch(() => null);
  if (res && !res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Сервер ответил ${res.status}`);
  }
  // Без этого локально удалённый файл, уже засинхронизированный раньше,
  // остался бы висеть в репозитории – а следующая синхронизация могла
  // притащить его обратно как "картинку, которой тут никогда не было"
  // (см. её же подробный комментарий у deleteRemoteMedia в js/sync.js).
  // Сама по себе тихая – деталей о том, настроена ли синхронизация,
  // здесь знать незачем, deleteRemoteMedia сама решит, что делать.
  //
  // await, а не "запустили и забыли": раньше это было фоновым вызовом
  // без ожидания, и при удалении СРАЗУ НЕСКОЛЬКИХ файлов подряд (поиск
  // осиротевших обложек – deleteAllOrphanedCovers в backup-history.js)
  // ничто не мешало нажать «Синхронизировать сейчас» раньше, чем
  // фоновые запросы на удаление в репозитории успевали дойти до конца.
  // Синхронизация в этот момент видела файл ещё не удалённым в
  // репозитории (запрос ещё летит) и тут же тянула его обратно на
  // диск как новый – реальный случай: 5 удалённых сирот возвращались
  // по одной за раз при синхронизации сразу после удаления. Вызывающая
  // сторона, которой ожидание не нужно (простая смена одной обложки),
  // как и раньше просто не ставит перед этим await – поведение для неё
  // не меняется.
  await deleteRemoteMedia(relPath);
}

// POST записи на сервер с проверкой ответа: ошибка сервера или сети
// становится исключением с понятным текстом, а не молчанием. Раньше
// быстрые правки из галереи (смена/удаление картинки у отзыва и у
// персонажа) не смотрели на ответ вовсе – при неудачной записи окно
// показывало новую картинку как сохранённую, хотя в файле её не было.
async function postRecordOrThrow(endpoint, body) {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || i18n("Сервер ответил {status}", { status: res.status }));
  }
  return res.json().catch(() => ({}));
}

// Общий порядок для удаления картинки из галереи записи (отзыв,
// «Любимое»): СНАЧАЛА сохраняем запись уже без этой картинки, и только
// потом удаляем файл. Раньше было наоборот – файл стирался первым, и
// если запись после этого не сохранялась, она оставалась со ссылкой на
// несуществующую картинку. При новом порядке худший исход – файл,
// на который больше никто не ссылается; его найдёт «Поиск осиротевших
// обложек». Поля записи откатываются, если сохранить не вышло.
//   fields – { gallery, active, external }: имена полей записи
//   (cover_gallery/cover_backup/cover или image_gallery/image_backup/image)
async function removeGalleryImage(record, url, images, fields, persist) {
  const before = {
    [fields.gallery]: record[fields.gallery],
    [fields.active]: record[fields.active],
    [fields.external]: record[fields.external],
  };
  const rest = images.filter((u) => u !== url);
  record[fields.gallery] = rest;
  if ((before[fields.active] || before[fields.external]) === url) {
    record[fields.active] = rest[0] || null;
    record[fields.external] = null;
  }
  try {
    await persist(record);
  } catch (e) {
    Object.assign(record, before);
    throw e;
  }
  // Запись уже сохранена без картинки – галерея должна это показать,
  // поэтому неудачу удаления самого файла сообщаем, но не пробрасываем.
  try {
    await deleteMediaFile(url);
  } catch (e) {
    alert(i18n("Картинка убрана из записи, но файл удалить не удалось: ") + e.message);
  }
}

// Смена активной картинки из галереи: галерея (js/gallery-modal.js)
// зовёт onSelect без ожидания и без перехвата ошибок, поэтому неудачу
// сохранения показываем здесь же и возвращаем запись как была.
async function selectGalleryImage(record, url, fields, persist) {
  const before = { [fields.active]: record[fields.active], [fields.external]: record[fields.external] };
  record[fields.external] = null;
  record[fields.active] = url;
  try {
    await persist(record);
  } catch (e) {
    Object.assign(record, before);
    alert(i18n("Не удалось сохранить: ") + e.message);
  }
}

// ── Загрузка картинки файлом: сжать в webp или оставить оригинал ──
// Общая часть для трёх почти одинаковых мест (add-cover.js: обложка
// отзыва, chars-edit.js: персонажи/темы, favorites-edit.js: «Любимое») –
// у всех трёх раньше был свой собственный copy-paste одной и той же
// canvas-конвертации. Ветка "оригинал" (человек попросил не сжимать –
// см. чекбокс рядом с полем загрузки) добавлена сюда одна на всех, а не
// утроена вместе с остальным.
function fileExtFromName(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name || "");
  return m ? m[1].toLowerCase() : "jpg";
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function compressImageToWebp(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      const maxSide = Math.max(width, height);
      if (maxSide > 1200) {
        const scale = 1200 / maxSide;
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d").drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob) return reject(new Error(i18n("Не удалось сконвертировать")));
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(",")[1]);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        },
        "image/webp",
        0.85
      );
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

// keepOriginal – true пропускает пересжатие целиком и отдаёт файл как
// есть, с его же расширением; false (как было раньше всегда) – webp
// через canvas, максимальная сторона 1200px, качество 0.85.
async function encodeUploadFile(file, keepOriginal) {
  if (keepOriginal) {
    return { base64: await readFileAsBase64(file), ext: fileExtFromName(file.name) };
  }
  return { base64: await compressImageToWebp(file), ext: "webp" };
}

// Готовые атрибуты для <img> – чтобы не расписывать data-* в каждом шаблоне.
// Возвращает строку вида: data-fallback="…" data-placeholder="…"
// Резервная копия подставляется только если основная ссылка вообще была:
// иначе первый же сбой заглушки увёл бы нас на копию по кругу.
function imgFallbackAttrs(primarySrc, backupSrc, placeholder) {
  const parts = [];
  if (primarySrc && backupSrc) parts.push(`data-fallback="${esc(backupSrc)}"`);
  if (placeholder) parts.push(`data-placeholder="${esc(placeholder)}"`);
  return parts.join(" ");
}

// src и запасные атрибуты для СВОЕЙ картинки (обложка, портрет): сначала
// копия на диске (backupSrc), потом внешняя ссылка (primarySrc), потом
// заглушка. Раньше порядок был обратный – ссылка первой, копия «на
// случай ошибки», – и у него был дефект: запасной вариант включается
// только событием error, а сайт, который не отвечает (TMDB и AniList у
// части пользователей – блокировки, VPN), не отдаёт ни картинку, ни
// ошибку, а просто молчит минутами. Обложка при этом оставалась пустой,
// хотя лежала на диске: на компьютере в итоге срабатывал таймаут, на
// телефоне владелец не дождался (ноябрь 2026). Копию из хранилища
// браузер отдаёт сразу, и интернет для показа не нужен вовсе.
//
// Ссылка остаётся запасным вариантом – на устройстве, куда копия ещё не
// доехала (синхронизация идёт по файлу), и у записи, где копии нет.
// Экспорт картинкой (proxyImagesToDataUrls в config.js) уже много версий
// берёт копию первой – теперь так же и на экране.
//
// НЕ для чужих паспортов (passports.js): там копия лежит в хранилище
// другого человека и на этом устройстве не откроется – там ссылка первой.
function imgAttrs(primarySrc, backupSrc, placeholder) {
  const parts = [`src="${esc(backupSrc || primarySrc || placeholder || "")}"`];
  // Запасной – то, что НЕ показали первым; нет второго варианта – нет
  // и запасного (иначе первый же сбой гонял бы картинку по кругу).
  if (backupSrc && primarySrc) parts.push(`data-fallback="${esc(primarySrc)}"`);
  if (placeholder) parts.push(`data-placeholder="${esc(placeholder)}"`);
  return parts.join(" ");
}

// ── Заглушка вместо картинки, которой нет ──────
// Раньше это была ссылка на placehold.co – то есть на каждую запись без
// обложки страница ходила в интернет за серым прямоугольником. В
// приложении, которое всё остальное держит у себя (шрифты, html2canvas –
// см. README), это единственное, что ломалось от отсутствия сети: без
// интернета вместо заглушки показывался значок битой картинки, и хуже
// всего на телефоне, где сети может не быть просто потому, что метро.
// Заодно каждый такой показ сообщал стороннему сайту, что и когда
// открывают.
//
// Рисуем сами: data:-ссылка ни за чем никуда не ходит, весит меньше
// запроса и выглядит там же и так же.
function imagePlaceholder(width, height, label = "?", { bg = "#111114", fg = "#4a4540" } = {}) {
  // Внутрь SVG попадает начало названия – из данных, то есть что угодно.
  // Угловые скобки и амперсанд сломали бы разметку самой картинки.
  const text = String(label ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const size = Math.round(Math.min(width, height) * 0.34);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="100%" height="100%" fill="${bg}"/>` +
    `<text x="50%" y="50%" fill="${fg}" font-family="Georgia, serif" font-size="${size}"` +
    ` text-anchor="middle" dominant-baseline="central">${text}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// ── Склонение числительных ─────────────────────
// plural(162, ["тайтл", "тайтла", "тайтлов"]) → "тайтла"
// plural(11,  ["тайтл", "тайтла", "тайтлов"]) → "тайтлов"
//
// Лежит здесь, а не в stats.js, где появился впервые: русское «1 записей»
// вылезает всюду, где есть счётчик, а stats.js подключают только те
// страницы, которым нужна статистика.
function plural(n, forms) {
  // Правило выбора формы зависит от языка (в русском три, в английском
  // две), поэтому живёт в i18n.js – здесь только вызов.
  return i18nPlural(n, forms);
}

// ── Подтверждение – в теме сайта, а не окном ОС ────────────────────
// window.confirm() рисует сама операционная система: чужой шрифт, чужое
// скругление, обрезанный текст, – единственное на весь сайт место, где
// это заметно. Один диалог на все страницы: DOM и стили создаются лениво,
// при первом вызове, дальше переиспользуются. Классы .modal-overlay/.modal
// – общие (style.css), поэтому тема и палитра подхватываются сами, без
// отдельной подгонки под каждый скин.
//
// Использование: if (!(await confirmDialog("Удалить «Тег»?"))) return;
// cancelLabel по умолчанию – «Отмена»; она же зовёт эту коробку и для
// диалога обновления (electron/main.js, executeJavaScript) со своими
// подписями – там «Отмена» читалась бы не в тему, поэтому там передают
// «Позже».
let confirmDialogEl = null;

function confirmDialog(message, okLabel = i18n("Удалить"), cancelLabel = i18n("Отмена"), { strict = false } = {}) {
  if (!confirmDialogEl) {
    confirmDialogEl = document.createElement("div");
    confirmDialogEl.id = "confirm-dialog-overlay";
    confirmDialogEl.className = "modal-overlay hidden";
    confirmDialogEl.innerHTML = `
      <div class="modal confirm-dialog">
        <div class="confirm-dialog-text"></div>
        <div class="confirm-dialog-actions">
          <button type="button" class="btn btn-ghost" data-act="cancel"></button>
          <button type="button" class="btn btn-primary" data-act="ok"></button>
        </div>
      </div>`;
    document.body.appendChild(confirmDialogEl);
  }

  const textEl = confirmDialogEl.querySelector(".confirm-dialog-text");
  const okBtn = confirmDialogEl.querySelector('[data-act="ok"]');
  const cancelBtn = confirmDialogEl.querySelector('[data-act="cancel"]');
  textEl.textContent = message;
  okBtn.textContent = okLabel;
  cancelBtn.textContent = cancelLabel;
  confirmDialogEl.classList.remove("hidden");
  okBtn.focus();

  return new Promise((resolve) => {
    const finish = (result) => {
      confirmDialogEl.classList.add("hidden");
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      confirmDialogEl.onclick = null;
      document.removeEventListener("keydown", onKey);
      resolve(result);
    };
    const onKey = (e) => {
      if (e.key === "Escape") finish(false);
    };
    okBtn.onclick = () => finish(true);
    cancelBtn.onclick = () => finish(false);
    // Клик по подложке – тот же жест, что и Отмена, а не ОК: случайный
    // клик мимо диалога не должен удалять то, что спросили удалить.
    // В строгом режиме (strict) подложка и Escape вообще не реагируют –
    // для диалогов вроде «доступно обновление», которые могут появиться
    // прямо посреди клика по чему-то другому: иначе тот самый клик,
    // пришедшийся на подложку, тихо считался бы отказом.
    confirmDialogEl.onclick = (e) => {
      if (!strict && e.target === confirmDialogEl) finish(false);
    };
    if (!strict) document.addEventListener("keydown", onKey);
  });
}

// ── «Есть несохранённые изменения» – общий диалог для любого маршрута ──
// Раньше у каждого места со своими несохранёнными правками (add.js,
// settings-edit.js) был свой вариант вопроса «Остаться / Уйти без
// сохранения», а кнопка «Остаться» просто отменяла уход, оставляя
// правки висеть несохранёнными до следующей попытки. У порядка
// (reviews-order.js, favorites-edit.js, chars-edit.js) такого вопроса
// не было вовсе – уйти можно было молча, потеряв перетасканный порядок.
//
// Здесь и то, и другое сразу: одна функция на любой маршрут (нынешний
// и будущий) – передать, дирижно ли сейчас, и как сохранить – и кнопка
// вместо «Остаться» реально сохраняет и сама уходит, а не просто гасит
// диалог. Строгий режим (см. confirmDialog) обязателен: если «Уйти без
// сохранения» стало настоящим действием, а не безопасным «остаться» по
// умолчанию, случайный клик мимо диалога/Escape не должен молча
// стирать правки.
//
// Возвращает true, если теперь можно продолжать уход (правок не было,
// сохранены, или человек осознанно отказался от них), false – если
// нужно остаться (сохранение запрошено, но не удалось – ошибку сам
// save() уже показал своим способом).
async function confirmLeaveIfDirty({ isDirty, save, message }) {
  if (!isDirty()) return true;
  const wantsSave = await confirmDialog(
    message || i18n("Есть несохранённые изменения."),
    i18n("Сохранить"),
    i18n("Без сохранения"),
    { strict: true }
  );
  if (!wantsSave) return true;
  await save();
  return !isDirty();
}

// ── Ввод строки – тоже своей коробкой, а не окном ОС ────────────────
// window.prompt() в Electron не просто выглядит чужим, как confirm(), –
// его там нет вовсе: вызов бросает «prompt() is not supported.». Из-за
// этого в настольном приложении молча не работали «Создать новое
// хранилище…» / «Открыть существующее…» (папку выбрал, а хранилище так
// и не завелось – вместо него ошибка про prompt) и «+ тир-лист» в
// редакторе персонажей. Ровно тот же диалог, что и confirmDialog, плюс
// поле ввода.
//
// Возвращает строку или null (отмена) – как и prompt(), чтобы вызывающий
// код отличал «оставил пустым» от «передумал».
let promptDialogEl = null;

function promptDialog(message, defaultValue = "", okLabel = i18n("Готово"), cancelLabel = i18n("Отмена")) {
  if (!promptDialogEl) {
    promptDialogEl = document.createElement("div");
    promptDialogEl.id = "prompt-dialog-overlay";
    promptDialogEl.className = "modal-overlay hidden";
    promptDialogEl.innerHTML = `
      <div class="modal confirm-dialog">
        <div class="confirm-dialog-text"></div>
        <input type="text" class="confirm-dialog-input" autocomplete="off">
        <div class="confirm-dialog-actions">
          <button type="button" class="btn btn-ghost" data-act="cancel"></button>
          <button type="button" class="btn btn-primary" data-act="ok"></button>
        </div>
      </div>`;
    document.body.appendChild(promptDialogEl);
  }

  const textEl = promptDialogEl.querySelector(".confirm-dialog-text");
  const input = promptDialogEl.querySelector(".confirm-dialog-input");
  const okBtn = promptDialogEl.querySelector('[data-act="ok"]');
  const cancelBtn = promptDialogEl.querySelector('[data-act="cancel"]');
  textEl.textContent = message;
  okBtn.textContent = okLabel;
  cancelBtn.textContent = cancelLabel;
  input.value = defaultValue ?? "";
  promptDialogEl.classList.remove("hidden");
  input.focus();
  input.select();

  return new Promise((resolve) => {
    const finish = (result) => {
      promptDialogEl.classList.add("hidden");
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      promptDialogEl.onclick = null;
      input.onkeydown = null;
      document.removeEventListener("keydown", onKey);
      resolve(result);
    };
    const onKey = (e) => {
      if (e.key === "Escape") finish(null);
    };
    // Enter прямо в поле – то же, что нажать «Готово»: иначе с
    // клавиатуры до кнопки пришлось бы добираться Tab'ом.
    input.onkeydown = (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      finish(input.value);
    };
    okBtn.onclick = () => finish(input.value);
    cancelBtn.onclick = () => finish(null);
    promptDialogEl.onclick = (e) => {
      if (e.target === promptDialogEl) finish(null);
    };
    document.addEventListener("keydown", onKey);
  });
}

// ── Растягиваемая боковая панель ────────────────
// Тот же приём, что в Обсидиане: тонкая полоска у правого края панели
// (#rail на главной, #sidebar в настройках), таскаешь мышью – ширина
// меняется и запоминается в localStorage per-панель, так что при
// следующем открытии остаётся та же. На телефоне полоски нет вовсе
// (см. CSS, display:none в мобильном брейкпоинте) – там подгонять
// нечего, ширина и так на весь экран.
// Возвращает функцию «отписаться»: два слушателя ниже висят на
// document, а не на самой панели, и переживают её. Для #rail на главной
// это неважно – панель одна и живёт столько же, сколько документ, – но
// маршрут #/settings-edit (js/routes/settings-edit.js) монтируется и
// размонтируется сколько угодно раз за сессию, и без снятия слушателей
// они копились бы на каждый заход в настройки. Возвращаемое значение
// можно спокойно игнорировать, как это и делает index.html.
function makeResizablePanel(panel, handle, storageKey, min, max) {
  if (!panel || !handle) return () => {};
  const saved = parseInt(localStorage.getItem(storageKey), 10);
  if (saved && saved >= min && saved <= max) panel.style.width = saved + "px";

  let dragging = false;
  let startX = 0;
  let startWidth = 0;

  handle.addEventListener("mousedown", (e) => {
    dragging = true;
    startX = e.clientX;
    startWidth = panel.getBoundingClientRect().width;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    e.preventDefault();
  });
  const onMove = (e) => {
    if (!dragging) return;
    const w = Math.max(min, Math.min(max, startWidth + (e.clientX - startX)));
    panel.style.width = w + "px";
  };
  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
    localStorage.setItem(storageKey, Math.round(panel.getBoundingClientRect().width));
  };
  document.addEventListener("mousemove", onMove);
  document.addEventListener("mouseup", onUp);
  return () => {
    document.removeEventListener("mousemove", onMove);
    document.removeEventListener("mouseup", onUp);
  };
}

// ── Глаз вместо галочки ─────────────────────────
// Открытый – показано, наведи скажет «Скрыть». Перечёркнутый – спрятано,
// наведи скажет «Показать». Кнопка, а не чекбокс: заодно подпись при
// наведении можно поставить любую, а не то, что браузер сам придумает
// для input. Раньше жила только в settings-edit.html – теперь общая,
// её же зовёт card-tags-list в add.html.
function eyeIcon(hidden) {
  return hidden
    ? `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.8 21.8 0 0 1 5.06-6.06M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 11 8 11 8a21.8 21.8 0 0 1-3.22 4.5M14.12 14.12a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`
    : `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
}
function eyeButton(hidden, onclickExpr) {
  return `<button type="button" class="icon-btn" title="${hidden ? i18n("Показать") : i18n("Скрыть")}" onclick="${onclickExpr}">${eyeIcon(hidden)}</button>`;
}

// ── Камера – кнопка «Сохранить как картинку» ────
// Раньше текстовая кнопка на всю подпись – рядом с другими короткими
// кнопками (admin-add-btn) она была заметно длиннее и перетягивала
// внимание. Теперь та же кнопка-иконка, что и у остальных
// вспомогательных действий (eyeButton выше): подпись – через нативный
// title при наведении, а не текстом на кнопке.
function cameraIcon() {
  return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3.2l1.6-2.4A2 2 0 0 1 9.47 2.6h5.06a2 2 0 0 1 1.67.9L17.8 6H21a2 2 0 0 1 2 2Z"></path><circle cx="12" cy="13" r="3.6"></circle></svg>`;
}
function cameraButton(onclickExpr, id) {
  return `<button type="button" class="icon-btn"${id ? ` id="${id}"` : ""} title="${i18n("Сохранить как картинку")}" onclick="${onclickExpr}">${cameraIcon()}</button>`;
}

// ── Подготовка узла перед html2canvas ───────────
// Общее для tlExport/statsExport/favExport: html2canvas клонирует
// снимаемый узел в отдельный iframe – это перезапускает часы CSS-
// анимации у клона с нуля, а не берёт уже доигранное состояние живой
// страницы. Без отключения анимаций карточки/разделы с
// animation: … both выходили на картинке частично прозрачными, будто
// сохранение застало их на середине появления, хотя на самой странице
// анимация давно закончилась. restore() возвращает как было.
function disableAnimations(container) {
  const animated = Array.from(container.querySelectorAll("*"));
  const prev = animated.map((el) => el.style.animation);
  animated.forEach((el) => {
    el.style.animation = "none";
  });
  return () => {
    animated.forEach((el, i) => {
      el.style.animation = prev[i];
    });
  };
}

// Ждать, пока все картинки в узле догрузятся (или отвалятся) – с
// пределом по времени, опросом, а не одним event-листенером. Картинки
// с data-fallback (imgFallbackAttrs в этом же файле) при ошибке сами
// переставляют себе src на резервную копию – это делает общий
// перехватчик error чуть выше, capture-листенер на document, который
// срабатывает раньше любого листенера на самой картинке. Слушать
// «первую» ошибку и сразу считать картинку готовой было бы неверно:
// src уже поменялся на резервную копию, но её загрузка только
// начинается – card ушла бы на снимок недогруженной. Опрос img.complete
// сам подхватывает каждую следующую попытку, сколько бы их ни было.
//
// Предел по времени нужен по другой причине: img[loading="lazy"] в
// узле, который специально держат за пределами экрана (офскрин-
// контейнер экспорта в js/favorites.js), браузер решает вообще не
// грузить, пока не окажется рядом с видимой областью, – а она никогда
// не окажется. img.complete тогда не станет true никогда, и без
// предела ожидание зависало бы навсегда – снимок «Любимого» из-за
// этого крутился бесконечно. Каждый вызывающий перед этим сам
// принудительно ставит loading="eager" (см. его же комментарий в
// tierlist.js/favorites.js/stats.js) именно для того, чтобы вместо
// «никогда» получить «когда-нибудь» – так что зависание навсегда
// самим пределом уже не грозит, а вот его ДЛИНА имеет значение сама по
// себе: у большого тир-листа (сотни местных картинок разом) браузер
// держит не больше 6 одновременных соединений на источник, и остальные
// просто стоят в очереди – никакой ошибки, они рано или поздно
// догрузятся, но фиксированных 8 секунд на сотни картинок может не
// хватить. Раньше это давало ровно то же самое пустое место на
// снимке, что и настоящая нехватка данных, – только по количеству
// картинок, а не по их отсутствию: с фильтром на один тип (десятки
// карточек) снимок собирался нормально, а с "все" (сотни) – нет.
// Поэтому предел растёт вместе с количеством картинок, а не остаётся
// фиксированным.
// Общий первый шаг перед html2canvas – tierlist.js/favorites.js/
// stats.js звали эти же три строки порознь, каждый копией предыдущего.
// __mobileForceResolveImages – только на телефоне (mobile/src/main.js):
// свой ленивый мост там резолвит src лишь у карточек, реально попавших
// во вьюпорт, а снимок собирает список целиком, в том числе то, что
// ниже прокрутки, – без принудительного резолва там оставался бы
// "сырой" /chars/... адрес, который waitForImages ниже принял бы за
// уже загруженный (ошибка загрузки тоже даёт img.complete===true), и
// на снимке было бы пусто именно там, где список длиннее экрана. На
// компьютере такой глобальной функции нет вовсе – вызов просто не
// находит её.
async function forceLoadImagesForExport(imgs) {
  imgs.forEach((img) => {
    img.loading = "eager";
  });
  await window.__mobileForceResolveImages?.(imgs);
  await waitForImages(imgs);
}

// Предел на сам html2canvas (см. её же вызовы в tierlist.js/favorites.js/
// stats.js) – фиксированных 20 секунд одинаково для всех размеров
// списка не хватало на телефоне: рисование сотен карточек честной
// растровой заливкой заметно дороже для мобильного GPU, чем для
// компьютерного, даже когда все картинки уже готовы (см. её же
// комментарий у safeCaptureScale про тот же контраст телефон/компьютер).
// На компьютере не трогаем – там 20 секунд уже проверены и достаточны
// даже для сотен карточек.
function captureTimeoutMs(imgCount) {
  if (!window.Capacitor?.isNativePlatform?.()) return 20000;
  return Math.max(20000, imgCount * 200);
}

function waitForImages(imgs, timeoutMs = Math.max(8000, imgs.length * 50)) {
  return Promise.all(
    imgs.map(
      (img) =>
        new Promise((resolve) => {
          const start = Date.now();
          const check = () => {
            if (img.complete || Date.now() - start > timeoutMs) {
              resolve();
              return;
            }
            setTimeout(check, 100);
          };
          check();
        })
    )
  );
}

// Предел по времени для самого html2canvas – по отдельной причине от
// waitForImages/fetchAsDataUrl выше: даже когда src каждой картинки
// уже заведомо безопасен (data:-URI или заглушка), сам html2canvas
// иногда всё равно виснет на чём-то своём внутреннем (шрифты, canvas
// определённого размера в конкретном браузере) без единого способа
// подсунуть ему свой таймаут изнутри библиотеки. Без внешнего предела
// кнопка-камера крутилась бы вечно вне зависимости от того, помогли
// ли остальные меры выше или нет, – это последняя страховка, а не
// замена им.
function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message || "Не дождались")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// ── Предел размера холста перед html2canvas ────
// GPU-ускоренный canvas ограничен максимальным размером текстуры
// видеокарты – часто 8192 или 16384 пикселей по одной стороне на
// компьютере, но заметно меньше на телефоне: у многих мобильных GPU
// (особенно недорогих/не самых новых) реальный потолок ближе к 4096.
// html2canvas в таком случае не падает с понятной ошибкой – он просто
// не дорисовывает содержимое за этой границей, и часть картинки
// выходит пустой, хотя все данные для неё были на месте. У большого
// тир-листа или годового дайджеста статистики (сотни карточек)
// итоговый холст на фиксированном scale:2 может запросто перешагнуть
// эту границу, а у того же самого списка, отфильтрованного до части
// карточек, – уложиться в неё без проблем. Вместо фиксированного
// масштаба – наибольший, при котором обе стороны остаются в
// безопасных пределах: для небольших списков это как и раньше 2, для
// очень больших – меньше, картинка чуть менее чёткая, но целиком, без
// пропусков. Достоверно узнать лимит конкретного устройства неоткуда –
// сама отрисовка не сообщает о нём никак, – поэтому на телефоне берём
// заведомо консервативный потолок вместо десктопного: 8000 на телефоне
// уже один раз оказался мал (верхние тиры срезало на реальном
// устройстве, хотя тот же список безопасно укладывался в песочнице без
// настоящей видеокарты).
function safeCaptureScale(node, desiredScale, maxDim) {
  const limit = maxDim ?? (window.Capacitor?.isNativePlatform?.() ? 4096 : 8000);
  const longestSide = Math.max(node.scrollWidth, node.scrollHeight) * desiredScale;
  return longestSide > limit ? (desiredScale * limit) / longestSide : desiredScale;
}

// ── Захват очень высокого элемента – по строкам, а не целиком ──────
// Три версии подряд объясняли пустые верхние тиры на большом снимке
// по-разному (предел GPU-текстуры – см. safeCaptureScale выше; жёсткий
// таймаут waitForImages; растр, не успевший обновиться после img.src =
// dataUrl) – и ни одна не подтвердилась на живых данных владельца (237
// отзывов, реальное хранилище). Прямая проверка показала: к моменту
// вызова html2canvas все <img> в «пустых» верхних тирах уже
// img.complete === true с настоящими naturalWidth/naturalHeight –
// данные готовы, декодированы, лежат в DOM. И всё равно верхняя четверть
// итогового холста выходит почти пустой (≈15% закрашенных пикселей
// против 60–75% в середине и внизу того же снимка, при том что предел
// холста из safeCaptureScale уже не превышен). Значит дело не в
// загрузке и не в декодировании
// вовсе, а в самом html2canvas – у очень высокого одиночного элемента
// (тут – тысячи css-пикселей до масштабирования) он не дорисовывает
// часть содержимого, и почему-то именно верхнюю часть.
//
// Обходной путь – не гадать дальше про внутренний баг библиотеки, а не
// подсовывать ей одну гигантскую цель целиком: снимаем каждого прямого
// ребёнка контейнера отдельным вызовом html2canvas (тир-лист и раньше
// был построен построчно – каждая строка это один ребёнок) и склеиваем
// результаты в один холст по их же getBoundingClientRect() – так
// сохраняются те же отступы между строками, что и в живой вёрстке.
// Контейнер с одним ребёнком или без детей тайлить нечем – тогда как и
// раньше, один вызов на весь узел.
async function captureTallElement(el, options) {
  const children = Array.from(el.children);
  if (children.length < 2) return html2canvas(el, options);

  const parentRect = el.getBoundingClientRect();
  const scale = options.scale ?? 1;
  const shots = [];
  for (const child of children) {
    const rect = child.getBoundingClientRect();
    const canvas = await html2canvas(child, options);
    shots.push({ canvas, x: rect.left - parentRect.left, y: rect.top - parentRect.top });
  }

  const out = document.createElement("canvas");
  out.width = Math.round(parentRect.width * scale);
  out.height = Math.round(parentRect.height * scale);
  const ctx = out.getContext("2d");
  if (options.backgroundColor) {
    ctx.fillStyle = options.backgroundColor;
    ctx.fillRect(0, 0, out.width, out.height);
  }
  for (const shot of shots) {
    ctx.drawImage(shot.canvas, Math.round(shot.x * scale), Math.round(shot.y * scale));
  }
  return out;
}

// ── Тултипы [data-tip] – общий JS, а не CSS ::after ────────────────
// Раньше подсказка у тега (.rtag) и у оценки (.grade-chip) рисовалась
// чистым CSS: ::after с content: attr(data-tip), position: absolute
// внутри самого элемента. Это ломалось всюду, где элемент лежит внутри
// чего-то с overflow: hidden/auto, – а это ровно то, что нужно карточке
// (.card, ради уголков-декораций) и модалке отзыва (.review-modal-panel,
// ради скролла): подсказка обрезалась по границе контейнера вместо
// того, чтобы вылезти поверх него, как и полагается всплывающей
// подсказке. Один плавающий элемент вне потока страницы, позиционируемый
// в JS, – тот же приём, что уже работает у тултипа тир-листа
// (js/tierlist.js, .tl-tooltip): такому чужой overflow не мешает.
//
// Показывается и наведением мыши, и нажатием пальца – см. ниже, там же
// про то, почему одного наведения оказалось мало.
let dataTipEl = null;

function dataTipEnsure() {
  if (!dataTipEl) {
    dataTipEl = document.createElement("div");
    dataTipEl.className = "data-tip-tooltip hidden";
    document.body.appendChild(dataTipEl);
  }
  return dataTipEl;
}

function dataTipPosition(target, tip) {
  const r = target.getBoundingClientRect();
  const centered = !target.classList.contains("grade-chip");
  const tw = tip.offsetWidth;
  const th = tip.offsetHeight;
  let x = centered ? r.left + r.width / 2 - tw / 2 : r.left;
  let y = r.top - th - 8;
  if (y < 4) y = r.bottom + 8; // не помещается сверху – показываем снизу
  x = Math.max(4, Math.min(x, window.innerWidth - tw - 4));
  tip.style.left = x + "px";
  tip.style.top = y + "px";
}

function dataTipShow(target) {
  const text = target.getAttribute("data-tip");
  if (!text) return;
  const tip = dataTipEnsure();
  tip.textContent = text;
  tip.classList.toggle("data-tip-tooltip--grade", target.classList.contains("grade-chip"));
  tip.classList.remove("hidden");
  dataTipPosition(target, tip);
}

function dataTipHide() {
  dataTipEl?.classList.add("hidden");
}

// ── Палец ──────────────────────────────────────
// Наведения на телефоне нет, и подсказок там не было вовсе. Не потому,
// что событие не приходило: после касания браузер сам шлёт «как будто
// мышью» mouseover, а следом mouseout – подсказка успевала появиться и
// пропасть в одном кадре, то есть мигала невидимо. Поэтому мало
// добавить обработку касаний, надо ещё и заткнуть на это время
// мышиные обработчики, иначе они гасят то, что только что показали.
//
// Само поведение – как у тултипа тир-листа (js/tierlist.js,
// tlBindTooltip), чтобы в одном приложении не было двух разных
// договорённостей: нажал – показалось, нажал ещё раз по тому же или
// куда-то мимо – убралось.
let dataTipTouchTarget = null;
let dataTipTouchAt = 0;

// Пока эта отметка свежая, mouseover/mouseout считаются отголоском
// касания, а не настоящей мышью. Полсекунды с запасом: подставные
// события приходят в те же миллисекунды, что и touchend.
const DATA_TIP_TOUCH_ECHO = 800;
const dataTipFromTouch = () => Date.now() - dataTipTouchAt < DATA_TIP_TOUCH_ECHO;

document.addEventListener(
  "touchstart",
  (e) => {
    dataTipTouchAt = Date.now();
    const target = e.target.closest?.("[data-tip]");

    // Мимо подсказки или повторно по той же – убрать.
    if (!target || !target.getAttribute("data-tip") || target === dataTipTouchTarget) {
      dataTipTouchTarget = null;
      dataTipHide();
      return;
    }

    // Подсказка внутри того, что само откроется по нажатию (карточка
    // отзыва на вкладке «Отзывы» – это role="button"): пусть открывается
    // карточка. Иначе одно нажатие и открывает отзыв, и вешает поверх
    // него подсказку в случайном месте экрана. Ничего при этом не
    // теряется: в самом отзыве те же теги и та же оценка лежат уже не
    // внутри кнопки, и там подсказка показывается как надо.
    if (target.closest('[role="button"], a[href], button')) {
      dataTipTouchTarget = null;
      dataTipHide();
      return;
    }

    dataTipTouchTarget = target;
    dataTipShow(target);
  },
  { passive: true }
);

// Отметку обновляем и на отпускании: подставные mouseover/mouseout
// приходят после него, а от долгого нажатия touchstart успевает
// состариться.
document.addEventListener("touchend", () => (dataTipTouchAt = Date.now()), { passive: true });

// Подсказка позиционируется относительно окна (position: fixed), так что
// при прокрутке она осталась бы висеть на месте, оторвавшись от того, к
// чему относится. Пальцем это первое, что делают после нажатия.
//
// capture: true обязателен: событие scroll не всплывает, и слушатель на
// window ловит только прокрутку самой страницы. А прокручивают ещё и
// то, внутри чего эти подсказки как раз и живут, – развёрнутый отзыв
// (.review-modal-panel со своим overflow-y).
document.addEventListener(
  "scroll",
  () => {
    dataTipTouchTarget = null;
    dataTipHide();
  },
  { passive: true, capture: true }
);

document.addEventListener("mouseover", (e) => {
  if (dataTipFromTouch()) return; // отголосок касания, см. выше
  const target = e.target.closest("[data-tip]");
  if (!target) return;
  dataTipShow(target);
});

document.addEventListener(
  "mouseout",
  (e) => {
    if (dataTipFromTouch()) return;
    const target = e.target.closest("[data-tip]");
    if (!target || !dataTipEl) return;
    // relatedTarget внутри той же подсказки-цели – не уход, а переход
    // между дочерними узлами (например, счётчиком внутри .stat-tag).
    if (target.contains(e.relatedTarget)) return;
    dataTipHide();
  },
  true
);

// ── Настоящая клавиатурная навигация, не любой keydown ─────────
// У браузерного :focus-visible есть подвох: он включается от ЛЮБОЙ
// клавиши, нажатой пока элемент в фокусе – даже голого Shift без
// всякой навигации. Кликнул мышью по карточке отзыва или по крестику
// модалки, потом нажал что угодно с клавиатуры – и вокруг элемента
// расцветает рамка, хотя человек её не просил и не Tab'ался туда.
// html.kb-nav – свой, честный признак: единственное, что его
// включает – клавиша Tab, единственное, что выключает – любой клик
// мышью. CSS (см. .review-card-wrap и .review-modal-panel в
// index.html) реагирует на него вместо :focus-visible.
document.addEventListener("keydown", (e) => {
  if (e.key === "Tab") document.documentElement.classList.add("kb-nav");
}, true);
document.addEventListener("mousedown", () => {
  document.documentElement.classList.remove("kb-nav");
}, true);

// ── Esc закрывает открытое – общее для всех страниц ────────────
// Каждая страница успела обзавестись своим способом закрыть открытое:
// у модалок (.modal-overlay, .review-modal-overlay) – клик по подложке
// (onclick="closeXOnOverlay(event)" или прямой addEventListener с тем
// же условием e.target === overlay), у выпадающих списков в add.html
// (.src-type-dropdown – «выпадающие списки с инлайн-добавлением») –
// свои closeXDropdown(). Вместо того чтобы заводить третий похожий
// обработчик на каждой новой странице, один слушатель здесь: клик по
// самой подложке синтетический (совпадает с условием в её же
// обработчике, так что закрывается по-настоящему, а не просто прячется
// класс), а closeXDropdown() зовутся, только если страница их вообще
// определила – на страницах без такого выпадающего списка это просто
// no-op. inline-переименование (startRenameTypePicker и т.п.) само
// останавливает всплытие на Escape, так что до этого слушателя не
// доходит и не мешает отмене прямо в поле.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  document
    .querySelectorAll(".modal-overlay:not(.hidden), .review-modal-overlay:not(.hidden)")
    .forEach((overlay) => overlay.click());
  ["closeTypeDropdown", "closeTypePickerDropdown", "closeStatusPickerDropdown"].forEach((fn) => {
    if (typeof window[fn] === "function") window[fn]();
  });
});

// ── Esc уходит со страницы – общее для видов-редакторов ──────
// add.html и маршруты-редакторы (#/settings-edit, #/backup-history и
// подобные) открываются только кликом из главной, и раньше единственным
// выходом была стрелка в шапке – с клавиатуры никак. Учитывает уже
// открытые модалки и выпадающие списки: тем Escape сначала просто
// закрывает их (см. общий обработчик выше), страницу это не покидает.
function enableEscapeToLeave(extraOpenSelector) {
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const selector = [".modal-overlay:not(.hidden)", ".review-modal-overlay:not(.hidden)", extraOpenSelector]
      .filter(Boolean)
      .join(", ");
    if (document.querySelector(selector)) return;
    location.href = "/";
  });
}

// ── Горячие клавиши – общий список и биндинги ──
// Один источник для подсказки по «?» на главной (index.html) и для
// справочной панели в настройках (маршрут #/settings-edit) – чтобы правка
// одного списка не расходилась с другим. Сами обработчики клавиш
// живут в index.html – там же, где вкладки и модалки, которыми они
// управляют; здесь только то, что выводится человеку на экран, и
// сами биндинги – общие для чтения и там, и там.
//
// Биндинг хранится по коду физической клавиши (e.code), а не по
// символу (e.key): «/» и «?» на многих раскладках вообще не
// печатаются, а код клавиши не зависит от раскладки. label – как эта
// клавиша называлась в момент, когда её нажали при перебиндинге,
// нужен только для подписи, в сравнении не участвует.
const DEFAULT_KEYBINDINGS = {
  search:    { code: "Slash", shift: false, label: "/" },
  newReview: { code: "KeyN",  shift: false, label: "N" },
  shortcuts: { code: "Slash", shift: true,  label: "?" },
};

function currentKeybindings() {
  const saved = window.SITE_KEYBINDINGS || {};
  const out = {};
  for (const action of Object.keys(DEFAULT_KEYBINDINGS)) {
    const b = saved[action];
    out[action] = b && b.code ? b : DEFAULT_KEYBINDINGS[action];
  }
  return out;
}

function keyBindingLabel(b) {
  return (b.shift ? "Shift+" : "") + (b.label || b.code);
}

function keyBindingMatches(e, b) {
  return e.code === b.code && e.shiftKey === !!b.shift;
}

// ── Одна проверка занятости на все три группы ──
// Сочетания живут в трёх местах: цифры 1–5 (переключение вкладок по
// порядку, зашито в index.html), обычные хоткеи (currentKeybindings) и
// привязки вкладок (currentTabKeyBindings). Раньше каждая группа
// проверяла на занятость только саму себя, и получались молчаливые
// накладки: вкладка, повешенная на «/», отбирала клавишу у поиска
// (обработчик вкладок стоит выше), а вкладка, повешенная на «1»,
// вообще не срабатывала – позиционный обработчик цифр перехватывал
// её ещё раньше. Ни о том, ни о другом человеку не сообщалось.
//
// Возвращает готовое объяснение, с кем именно конфликт, или null.
function keyBindingConflict(result, { action = null, tabId = null } = {}) {
  const sameKey = (b) =>
    b &&
    ((result.type === "mouse" && b.type === "mouse" && b.button === result.button) ||
      (result.type !== "mouse" && b.type !== "mouse" && b.code === result.code && !!b.shift === !!result.shift));

  if (result.type !== "mouse" && !result.shift && /^Digit[1-5]$/.test(result.code)) {
    return i18n("Цифры 1–5 уже переключают вкладки по порядку.");
  }

  const ACTION_NAMES = {
    search: i18n("Поиск в «Отзывах»"),
    newReview: i18n("Новый отзыв"),
    shortcuts: i18n("Список горячих клавиш"),
  };
  for (const [a, b] of Object.entries(currentKeybindings())) {
    if (a !== action && sameKey(b)) {
      return i18n("Эта клавиша уже занята: {what}.", { what: ACTION_NAMES[a] || a });
    }
  }

  for (const [id, b] of Object.entries(currentTabKeyBindings())) {
    if (id !== tabId && sameKey(b)) {
      const label = typeof window.siteLabel === "function" ? window.siteLabel("nav", id, id) : id;
      return i18n("Эта клавиша уже занята вкладкой «{tab}».", { tab: label });
    }
  }
  return null;
}

function keyboardShortcutsList() {
  const kb = currentKeybindings();
  return [
    { keys: ["1", "5"], range: true, desc: i18n("Переключить вкладку"), settingsHide: true },
    { action: "search", keys: [keyBindingLabel(kb.search)], desc: i18n("Поиск в «Отзывах»") },
    { action: "newReview", keys: [keyBindingLabel(kb.newReview)], desc: i18n("Новый отзыв"), adminOnly: true },
    { action: "shortcuts", keys: [keyBindingLabel(kb.shortcuts)], desc: i18n("Список горячих клавиш") },
    // fixed – не перебиндивается: в настройках показывается строкой без
    // кнопки «Изменить» (приглушённо), чтобы весь список клавиш был в одном
    // месте. ← → – листание отзывов в открытом окне отзыва (reviews.js).
    { keys: ["←", "→"], desc: i18n("Листать отзывы в окне"), fixed: true },
    { keys: ["Esc"], desc: i18n("Закрыть окно"), fixed: true },
  ];
}
// editable – только для панели «Горячие клавиши» в настройках: рядом с
// перебиндиваемыми строками рисует кнопку «Изменить». В подсказке по
// «?» на главной этого не должно быть – там просто справка.
// settingsHide – строки, которые в настройках лишние: «1–5» дублирует
// отдельный раздел «Переключение вкладок» рядом на той же странице; в
// подсказке по «?» на главной она остаётся. «Esc» и «← →» – не
// перебиндиваемые (fixed): в настройках они есть, но без кнопки.
function keyboardShortcutsHtml(editable) {
  const admin = typeof isAdmin === "function" && isAdmin();
  return keyboardShortcutsList()
    .filter((s) => !s.adminOnly || admin)
    .filter((s) => !editable || !s.settingsHide)
    .map((s) => {
      const keys = s.range
        ? `<span class="kbd">${esc(s.keys[0])}</span>–<span class="kbd">${esc(s.keys[1])}</span>`
        : s.keys.map((k) => `<span class="kbd">${esc(k)}</span>`).join("");
      const editBtn = editable && s.action
        ? `<button type="button" class="btn-mini" data-rebind="${s.action}" onclick="startRebindShortcut(${jsArg(s.action)}, this)">${i18n("Изменить")}</button>`
        : "";
      return `<div class="shortcut-row${s.fixed ? " shortcut-fixed" : ""}"><span class="shortcut-keys">${keys}</span><span class="shortcut-desc">${esc(s.desc)}</span>${editBtn}</div>`;
    })
    .join("");
}

// ── Перебиндинг – только в настройках ──────────
// «Изменить» переводит кнопку в режим ожидания следующей клавиши;
// Escape отменяет, любая другая клавиша (кроме голых модификаторов)
// сохраняется. Совпадение с уже занятой комбинацией – отказ, а не
// молчаливая замена: два действия на одной клавише работали бы как
// повезёт, в зависимости от порядка проверки в обработчике.
let rebindingAction = null;
async function startRebindShortcut(action, btn) {
  if (rebindingAction) return; // уже ждём другую клавишу – не начинать вторую одновременно
  rebindingAction = action;
  const prevLabel = btn.textContent;
  btn.textContent = i18n("Нажмите клавишу…");
  btn.disabled = true;

  const finish = async (result) => {
    document.removeEventListener("keydown", onKey, true);
    rebindingAction = null;
    if (result) {
      const clash = keyBindingConflict(result, { action });
      if (clash) {
        backupToastGlobal(clash, false);
      } else {
        try {
          await patchSiteSettings((settings) => {
            settings.keyBindings = { ...(settings.keyBindings || {}), [action]: result };
          });
          window.SITE_KEYBINDINGS = { ...(window.SITE_KEYBINDINGS || {}), [action]: result };
        } catch (e) {
          backupToastGlobal(e.message, false);
        }
      }
    }
    if (typeof window.refreshShortcutsPanel === "function") window.refreshShortcutsPanel();
    else { btn.textContent = prevLabel; btn.disabled = false; }
  };

  const onKey = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") return finish(null);
    if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return; // ждём настоящую клавишу дальше
    finish({ code: e.code, shift: e.shiftKey, label: e.key.length === 1 ? e.key.toUpperCase() : e.key });
  };
  document.addEventListener("keydown", onKey, true);
}
// Тост есть не на каждой странице (собственный backupToast – только у
// backup-history.js) – здесь свой минимальный, без зависимости.
// ms – сколько держать: длинную подсказку («что дальше делать») за 3,5 с
// не успеть прочитать.
function backupToastGlobal(text, ok, ms = 3500) {
  const el = document.createElement("div");
  el.className = "toast " + (ok ? "ok" : "err");
  el.setAttribute("role", "status");
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

// ── Переключение вкладок – своя клавиша или кнопка мыши ────────
// По умолчанию вкладки переключаются цифрами 1–5 по видимой позиции
// (сама адаптируется к скрытым вкладкам – см. index.html). Здесь –
// необязательная привязка ПОВЕРХ цифр: конкретная клавиша или кнопка
// мыши на конкретную вкладку по её id, а не по позиции, поэтому не
// требует отдельной адаптации при скрытии других вкладок.
const TAB_IDS = ["now", "favorites", "reviews", "stats", "tierlist"];

function currentTabKeyBindings() {
  return window.SITE_TAB_KEYBINDINGS || {};
}

function tabBindingLabel(b) {
  if (!b) return "";
  if (b.type === "mouse") return b.label;
  return (b.shift ? "Shift+" : "") + (b.label || b.code);
}

function tabBindingMatchesKey(e, b) {
  return !!b && b.type === "key" && e.code === b.code && e.shiftKey === !!b.shift;
}

function tabBindingMatchesMouse(e, b) {
  return !!b && b.type === "mouse" && e.button === b.button;
}

function tabSwitchBindingsHtml() {
  const bindings = currentTabKeyBindings();
  // Без своей клавиши вкладка всё равно переключается цифрой – по
  // позиции среди ВИДИМЫХ вкладок рельсы, тем же счётом, что и сам
  // обработчик цифр в index.html (visibleTabBtns). Раньше здесь стояло
  // «не задано» прямо под пояснением «цифры 1–5 переключают вкладки» –
  // одно противоречило другому.
  const visible = Array.from(document.querySelectorAll(".rail-tabs .tab-btn:not([hidden])")).map((btn) =>
    btn.getAttribute("aria-controls")
  );
  return TAB_IDS.map((id) => {
    const label = typeof window.siteLabel === "function" ? window.siteLabel("nav", id, id) : id;
    const b = bindings[id];
    const pos = visible.indexOf(`tab-${id}`);
    // Клавиша слева, название, пометка справа («по умолчанию» стояла между
    // клавишей и названием: «1 по умолчанию Статусы» читалось как «по
    // умолчанию – Статусы»).
    const current = b
      ? `<span class="kbd">${esc(tabBindingLabel(b))}</span>`
      : pos >= 0 && pos < 5
        ? `<span class="kbd">${pos + 1}</span>`
        : "";
    const note = b
      ? ""
      : pos >= 0 && pos < 5
        ? `<span class="shortcut-note">${esc(i18n("по умолчанию"))}</span>`
        : `<span class="shortcut-note">${esc(i18n(pos < 0 && visible.length ? "вкладка скрыта" : "не задано"))}</span>`;
    const clearBtn = b
      ? `<button type="button" class="btn-mini" onclick="clearTabKeyBinding(${jsArg(id)})">${i18n("Очистить")}</button>`
      : "";
    return `<div class="shortcut-row">
      <span class="shortcut-keys">${current}</span>
      <span class="shortcut-desc">${esc(label)}</span>
      ${note}
      <button type="button" class="btn-mini" data-rebind-tab="${id}" onclick="startRebindTabKey(${jsArg(id)}, this)">${i18n("Изменить")}</button>
      ${clearBtn}
    </div>`;
  }).join("");
}

async function clearTabKeyBinding(id) {
  try {
    const bindings = { ...currentTabKeyBindings() };
    delete bindings[id];
    await patchSiteSettings((settings) => {
      settings.tabKeyBindings = bindings;
    });
    window.SITE_TAB_KEYBINDINGS = bindings;
  } catch (e) {
    backupToastGlobal(e.message, false);
  }
  if (typeof window.refreshTabKeyBindingsPanel === "function") window.refreshTabKeyBindingsPanel();
}

// «Изменить» слушает и клавиатуру, и мышь одновременно – что сработает
// первым, то и биндится. Левая кнопка мыши не биндится вообще: ей
// открывают эту же панель и жмут другие кнопки, отличить намеренный
// клик по действию от «выбираю мышь как биндинг» было бы нечем.
let rebindingTabAction = null;
async function startRebindTabKey(tabId, btn) {
  if (rebindingTabAction) return;
  rebindingTabAction = tabId;
  const prevLabel = btn.textContent;
  btn.textContent = i18n("Нажмите клавишу или кнопку мыши…");
  btn.disabled = true;

  const finish = async (result) => {
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("mousedown", onMouse, true);
    rebindingTabAction = null;
    if (result) {
      const clash = keyBindingConflict(result, { tabId });
      if (clash) {
        backupToastGlobal(clash, false);
      } else {
        try {
          const next = { ...currentTabKeyBindings(), [tabId]: result };
          await patchSiteSettings((settings) => {
            settings.tabKeyBindings = next;
          });
          window.SITE_TAB_KEYBINDINGS = next;
        } catch (e) {
          backupToastGlobal(e.message, false);
        }
      }
    }
    if (typeof window.refreshTabKeyBindingsPanel === "function") window.refreshTabKeyBindingsPanel();
    else { btn.textContent = prevLabel; btn.disabled = false; }
  };

  const onKey = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") return finish(null);
    if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
    finish({ type: "key", code: e.code, shift: e.shiftKey, label: e.key.length === 1 ? e.key.toUpperCase() : e.key });
  };
  const onMouse = (e) => {
    if (e.button === 0) return; // левая – обычный клик по панели, не биндинг
    e.preventDefault();
    e.stopPropagation();
    const names = { 1: i18n("Средняя кнопка"), 3: i18n("Кнопка «Назад»"), 4: i18n("Кнопка «Вперёд»") };
    finish({ type: "mouse", button: e.button, label: names[e.button] || i18n("Кнопка мыши {n}", { n: e.button }) });
  };
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("mousedown", onMouse, true);
}

// ── Ряд кнопок одной строкой с прокруткой ──────
// Годы в «Статистике», вкладки статусов, разделы «Любимого», тир-листы,
// чипы типов: кнопок бывает больше, чем помещается, и переносом они
// вставали в два-три ряда над списком (а у закреплённой строки ещё и
// съедали экран). Owner попросил везде так, как уже было у годов в
// «Статистике» (ноябрь 2026): одна строка, прокрутка вбок, затенённый край.
//
// Разметка – класс .hscroll у самого ряда (стили в style.css), вызов –
// hscrollRow(ряд) после каждой отрисовки и после смены выбранной кнопки:
//   – колесо мыши листает ряд вбок (у мыши нет горизонтальной прокрутки);
//   – край затеняется только с той стороны, где правда есть скрытые
//     кнопки (классы hs-l/hs-r): ряд, который помещается, выглядит как
//     раньше, а дошли до конца – затенение у этого края пропадает;
//   – выбранная кнопка (.active) прокручивается в видимую часть, если
//     оказалась за краем (переключили раздел свайпом или открыли год).
// Повторный вызов на том же ряду безопасен: слушатели вешаются один раз.
function hscrollSync(el) {
  const max = el.scrollWidth - el.clientWidth;
  el.classList.toggle("hs-l", max > 1 && el.scrollLeft > 1);
  el.classList.toggle("hs-r", max > 1 && el.scrollLeft < max - 1);
}

function hscrollRow(el) {
  if (!el) return;
  el.classList.add("hscroll");
  if (!el.dataset.hscrollBound) {
    el.dataset.hscrollBound = "1";
    el.addEventListener("scroll", () => hscrollSync(el), { passive: true });
    el.addEventListener(
      "wheel",
      (e) => {
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
        el.scrollLeft += e.deltaY;
        e.preventDefault();
      },
      { passive: false }
    );
    // Ширина ряда меняется вместе с окном (и когда догрузился шрифт).
    if (typeof ResizeObserver === "function") new ResizeObserver(() => hscrollSync(el)).observe(el);
  }
  const active = el.querySelector(".active");
  if (active) {
    // По рамкам на экране, а не offsetLeft: у закреплённой строки (sticky)
    // кнопки отсчитывают offsetLeft от неё самой, у обычной – от раздела.
    const left = active.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft;
    const right = left + active.offsetWidth;
    if (left < el.scrollLeft || right > el.scrollLeft + el.clientWidth) {
      el.scrollLeft = Math.max(0, left - (el.clientWidth - active.offsetWidth) / 2);
    }
  }
  hscrollSync(el);
}

function hscrollAll(root) {
  root?.querySelectorAll(".hscroll").forEach(hscrollRow);
}

// ── Шторка снизу (телефон) ───────────────────────
// Список действий, выезжающий от нижнего края, как меню «⋯» в
// приложениях телефона. Первой появилась в «Любимом» (owner, ноябрь
// 2026): там у раздела три действия – «Добавить», «Порядок», «Сохранить
// как картинку», – и тремя кнопками рядом с разделами им не хватало
// места. items: [{ label, icon?, count?, active?, run }]. Закрывается
// касанием мимо, Esc и кнопкой «Назад» браузера не трогается – шторка
// живёт до первого выбора.
function actionSheet(title, items) {
  closeActionSheet();
  const back = document.createElement("div");
  back.className = "action-sheet-back";
  const box = document.createElement("div");
  box.className = "action-sheet";
  box.setAttribute("role", "menu");
  if (title) box.setAttribute("aria-label", title);
  box.innerHTML =
    (title ? `<div class="action-sheet-title">${esc(title)}</div>` : "") +
    items
      .map(
        (it, i) =>
          `<button type="button" role="menuitem" class="action-sheet-item${it.active ? " active" : ""}" data-i="${i}">${it.icon || ""}<span class="action-sheet-label">${esc(it.label)}</span>${it.count != null ? `<span class="action-sheet-count">${esc(String(it.count))}</span>` : ""}</button>`
      )
      .join("");
  back.addEventListener("click", closeActionSheet);
  box.addEventListener("click", (e) => {
    const btn = e.target.closest(".action-sheet-item");
    if (!btn) return;
    closeActionSheet();
    items[btn.dataset.i]?.run?.();
  });
  document.addEventListener("keydown", actionSheetOnKey, true);
  document.body.append(back, box);
  box.querySelector(".action-sheet-item")?.focus({ preventScroll: true });
}

function actionSheetOnKey(e) {
  if (e.key !== "Escape") return;
  e.stopPropagation();
  closeActionSheet();
}

function closeActionSheet() {
  document.removeEventListener("keydown", actionSheetOnKey, true);
  document.querySelectorAll(".action-sheet, .action-sheet-back").forEach((el) => el.remove());
}
// Смена экрана (кнопка «Назад» телефона, переход по ссылке) – шторка
// закрывается: иначе она оставалась висеть поверх нового экрана.
window.addEventListener("hashchange", closeActionSheet);

// ── Квадратные обложки в высоких рамках ─────────────
// Рамки обложек во всём приложении 2:3, а картинка кладётся с
// object-fit: cover. Квадратная обложка (альбом, иконка игры) при этом
// теряет треть по бокам: пропадают надписи и рамка по краям. Поэтому
// квадратной картинке в высокой рамке ставим класс cover-square (стиль –
// в style.css): она показывается целиком, поля заполняет фон рамки.
// Решает сама картинка, а не тип записи: свои типы получают случайный
// ключ, и привязываться к нему нельзя. Событие load не всплывает, поэтому
// слушаем его в фазе захвата – так ловятся и картинки, которые рисуются
// заново через innerHTML.
document.addEventListener(
  "load",
  (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement)) return;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) return;
    const squareArt = w / h >= 0.9 && w / h <= 1.12;
    if (!squareArt) {
      // src сменился на не квадратную (запасная копия, замена обложки)
      img.classList.remove("cover-square");
      return;
    }
    if (img.classList.contains("cover-square")) return;
    if (getComputedStyle(img).objectFit !== "cover") return;
    // Форма рамки: по размеру на экране, а если картинка сейчас не
    // отрисована (скрытая вкладка) – по заданному aspect-ratio.
    let frame = img.clientHeight ? img.clientWidth / img.clientHeight : 0;
    if (!frame) {
      const m = /([\d.]+)\s*\/\s*([\d.]+)/.exec(getComputedStyle(img).aspectRatio);
      if (m) frame = Number(m[1]) / Number(m[2]);
    }
    if (frame && frame < 0.85) img.classList.add("cover-square");
  },
  true
);
