# holo-web API — полное руководство

Для того, кто пишет приложение (iOS, Android, что угодно) и забирает из сервиса
3D-модели, анимации и эффекты. Всё API — только чтение, без авторизации, JSON
поверх HTTPS.

- **Swagger** — каждый запрос можно выполнить прямо в браузере: [`/api-docs/`](./)
- **Эффекты в деталях** (шейдеры, формулы, рецепты для RealityKit/Metal): [`mobile.html`](./mobile.html)
- **Эталоны для самопроверки**: `GET /api/v1/effects/holo_glitch/reference`

---

## 1. Быстрый старт — 5 минут

Адрес сервиса — тот, по которому открыт этот документ: всё, что ниже начинается
с `BASE`, — это он (например `https://something.trycloudflare.com`).

```bash
# 1. Жив ли сервис
curl -s BASE/api/v1/health
# {"ok":true,"catalog_version":8}

# 2. Весь каталог: риги, модели, анимации, эффекты
curl -s BASE/api/v1/catalog | jq .

# 3. Скачать GLB первой модели
URL=$(curl -s BASE/api/v1/catalog | jq -r '.models[0].files[] | select(.format=="glb") | .url')
curl -s -o model.glb "$URL"
```

Если `health` отвечает — всё остальное тоже работает. Если нет — раздел 12.

### Минимальный клиент (Swift)

```swift
struct Catalog: Decodable {
  let catalog_version: Int
  let models: [Model]
  let animations: [Animation]
}
struct Model: Decodable {
  let id: String, name: String, rig_id: String?
  let height_m: Double
  let files: [File]
}
struct Animation: Decodable {
  let id: String, name: String, command: String, rig_id: String
  let files: [File]
}
struct File: Decodable { let format: String, url: String, content_hash: String, size_bytes: Int }

let base = URL(string: "https://BASE")!
let (data, _) = try await URLSession.shared.data(from: base.appending(path: "api/v1/catalog"))
let catalog = try JSONDecoder().decode(Catalog.self, from: data)
```

Незнакомые поля JSON **игнорируйте**: сервис добавляет новые, не ломая старые.

---

## 2. Как устроены данные

| Сущность | Что это | Ключевые поля |
|---|---|---|
| **Rig** (риг) | Скелет: набор костей с именами | `id`, `bone_count`, `root_bone` |
| **Model** (модель) | Персонаж или статичный объект | `id`, `rig_id` (`null` — статичная), `height_m`, `files`, `effects` |
| **Animation** (анимация) | Движение для скелета | `id`, `command`, `rig_id`, `loop`, `clips`, `files` |
| **Effect** (эффект) | Что рисовать поверх модели | `id`, `trigger`, `params`; у модели — `effects[].settings` |

Главное правило: **анимация играет на модели, только если у них одинаковый `rig_id`.**
Анимация привязывается к костям по имени; на чужом скелете она «играет», но
ничего не двигается.

### Версии

- `catalog_version` — номер всего каталога. Меняется **тогда и только тогда**,
  когда что-то в каталоге изменилось. Отличный ключ для «надо ли обновляться».
- `version` у модели/анимации — её собственная версия, растёт при переопубликации.
- `content_hash` у файла — SHA-256 его байтов. Одинаковый хэш = те же байты.

### Файлы и форматы

Каждая запись в `files` — `{ format, url, content_hash, size_bytes }`.

| Формат | Что внутри | Для чего |
|---|---|---|
| `glb` | glTF 2.0 binary: меш, скелет, текстуры, клипы | универсально, проверено сквозным путём |
| `usdz` | USD для RealityKit | нативно на iOS (на устройстве ещё не проверялся) |
| `fbx` | FBX | Unity и т. п. |
| `obj` | `.zip` c `.obj` + `.mtl` + текстуры | только статичные модели, без скелета |

URL файла **никогда не меняется и не протухает**: один раз опубликованный файл
отдаётся вечно (`Cache-Control: immutable`). Кэшируйте по `content_hash`.

Нужен только один формат — попросите каталог сразу отфильтрованным:
`GET /api/v1/catalog?format=glb` (у каждой записи останется один файл, записи без
этого формата выпадут).

---

## 3. Эндпоинты

Все пути — от `BASE/api/v1`.

| Метод | Путь | Что возвращает |
|---|---|---|
| GET | `/health` | `{ ok, catalog_version }` — жив ли сервис |
| GET | `/catalog?format=` | Весь каталог: `rigs`, `models`, `animations`, `effects` |
| GET | `/models/{id}?format=` | Одна модель — тот же объект, что в каталоге |
| GET | `/animations?rig_id=&model_id=&format=` | Анимации: все, одного рига, или одобренные для модели |
| GET | `/rigs` | Риги, на которые ссылается опубликованный контент |
| GET | `/files/{kind}/{id}/v{version}/{filename}` | Сам файл (URL берите из `files[].url`, не собирайте руками) |
| GET | `/effect-tracks/{model}/{animation}` | Где рисовать глитч для пары «модель + анимация» |
| GET | `/contact-points/{model}` | Точки касания модели для живого глитча при столкновениях |
| GET | `/effects/holo_glitch/reference` | Эталонные примеры всей арифметики эффектов |

### `GET /health`

```json
{ "ok": true, "catalog_version": 8 }
```

### `GET /catalog`

```jsonc
{
  "manifest_version": 1,
  "catalog_version": 8,
  "generated_at": "2026-09-29T19:30:10Z",
  "rigs": [ { "id": "rig_std_mixamo", "name": "Mixamo", "bone_count": 65, "root_bone": "mixamorig:Hips" } ],
  "models": [ {
    "id": "mdl_01J8…",
    "kind": "character",
    "name": "Ирис",
    "rig_id": "rig_std_mixamo",          // null — статичная модель, анимации не играют
    "version": 3,
    "height_m": 1.68,                     // ставьте в AR в реальном размере
    "capabilities": ["animated", "…"],   // проверяйте членство, незнакомые значения игнорируйте
    "min_app_version": "0.0.0",           // приложение старее — скрыть запись
    "unlocked_by": [],                    // пусто = бесплатно
    "default_animation_id": "anim_idle", // что включить сразу, или null
    "approved_animations": [ { "animation_id": "anim_wave", "same_rig": true } ],
    "effects": [ /* раздел 6 */ ],
    "tags": [],
    "thumbnail": { "url": "BASE/api/v1/files/models/mdl_01J8…/v3/thumbnail.png", "content_hash": "sha256:…", "size_bytes": 184233 },
    "files": [
      { "format": "glb",  "url": "BASE/api/v1/files/models/mdl_01J8…/v3/model.glb",  "content_hash": "sha256:…", "size_bytes": 5123456 },
      { "format": "usdz", "url": "BASE/api/v1/files/models/mdl_01J8…/v3/model.usdz", "content_hash": "sha256:…", "size_bytes": 6012345 }
    ],
    "published_at": "2026-09-28T13:50:02Z"
  } ],
  "animations": [ {
    "id": "anim_sit",
    "name": "Сесть",
    "command": "sit",                     // стабильный ключ для вашего UI — не name и не id
    "rig_id": "rig_std_mixamo",
    "category": "pose",
    "loop": false,
    "version": 2,
    "clips": [ { "name": "Sit", "duration_s": 1.67 } ],
    "min_app_version": "0.0.0",
    "files": [ { "format": "glb", "url": "…", "content_hash": "sha256:…", "size_bytes": 812345 } ],
    "published_at": "…"
  } ],
  "effects": [ /* определения эффектов, раздел 6 */ ],
  "effect_presets": [ /* пресеты эффектов для AR-интерфейса, раздел 6.8; [] — если нет */ ]
}
```

Заголовок `ETag: "c8s4"` (или `"c8s4.glb"` с `?format=`; значение непрозрачное — храните и присылайте как есть). Пришлите его в
`If-None-Match` — если каталог не менялся, ответ `304` без тела.

### `GET /animations`

- без параметров — все опубликованные;
- `?rig_id=rig_std_mixamo` — только этого скелета (то, что можно играть на модели этого рига);
- `?model_id=mdl_…` — только одобренные оператором для этой модели, в порядке одобрения
  (тот же список, что `approved_animations` модели); `404`, если модели нет в каталоге.

```json
{ "animations": [ { "id": "anim_sit", "command": "sit", "…": "…" } ] }
```

### Ошибки

Все ошибки одного вида, ветвитесь по `code`, не по тексту:

```json
{ "error": { "code": "NOT_FOUND", "message": "Model not found or not published" } }
```

| HTTP | `code` | Когда |
|---|---|---|
| 400 | `BAD_REQUEST` | неизвестный `format`, повторённый параметр |
| 404 | `NOT_FOUND` | нет такой записи, или она не опубликована (сервис не различает) |
| 500 | `INTERNAL` | сбой на стороне сервиса — повторите позже |
| 503 | — | инстанс без данных (оператор ещё не выпустил контент) |

---

## 4. Синхронизация — как держать приложение в актуальном виде

Рекомендуемый цикл (при старте и, например, раз в минуту):

1. `GET /catalog` с `If-None-Match: <последний ETag>`.
2. `304` — ничего не менялось, стоп.
3. `200` — для каждого файла сравните `content_hash` с кэшем; скачайте только новые/изменённые.
4. Записи, пропавшие из каталога, скройте; их файлы удаляйте лениво. Уже скачанные
   файлы продолжают работать — опубликованный URL не отзывается.
5. Записи с `min_app_version` выше вашей версии — скрыть.
6. Анимацию играйте на модели **только если `rig_id` совпадает**.
7. UI-команды мапьте через `command`, никогда через `name` или `id`.

```swift
var request = URLRequest(url: base.appending(path: "api/v1/catalog"))
if let etag = cachedEtag { request.setValue(etag, forHTTPHeaderField: "If-None-Match") }
let (data, response) = try await URLSession.shared.data(for: request)
if (response as? HTTPURLResponse)?.statusCode == 304 { return } // всё как было
cachedEtag = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "ETag")
```

---

## 5. Модели и анимации на практике

- **Размер.** Модели нормализованы в метры: `height_m` — реальная высота, ставьте как есть.
  Модель стоит ногами на полу (min Y = 0).
- **Статичные модели** (`rig_id: null`) — статуи, сканы, предметы: анимаций нет.
- **Клипы.** В файле анимации может быть несколько клипов (`clips[].name`); обычно один.
- **Одобренные анимации** (`approved_animations`) — оператор посмотрел их на этой модели
  и признал корректными. **Проигрывайте только их** (или `GET /animations?model_id=`).
  Клипы, встроенные в сам файл модели, не показывайте: их никто не проверял (решение 0031). `same_rig: false` одобрено на перенесённом с другого
  скелета предпросмотре: без собственного ретаргетинга такую анимацию не проиграть.
- **Привязка по именам костей.** USD не допускает `:` в путях; если ваш движок переименовал
  кости, сравнивайте имена после удаления `[ ] . : /` и замены пробелов на `_`.

---

## 6. Эффекты

В каталоге два места:

- `effects` верхнего уровня — **определения**: `{ id, name, trigger, computed_by, customizable, params }` —
  какие эффекты сервис знает и как они выглядят по умолчанию;
- `effects` у модели — **что включено для этой модели** и с какими настройками:
  `{ effect_id, settings, tracks, contact_points }`.

Незнакомый `effect_id` — просто пропустите. Эффектов у модели может быть несколько
одновременно; в шейдере они складываются.

| `id` | `trigger` | Суть | Что скачать |
|---|---|---|---|
| `holo_glitch` | `deformation` | Голограмма-глитч там, где анимация ломает модель, и там, где модель касается реального объекта | дорожки `tracks[]` и точки касания `contact_points` |
| `holo_rain` | `signal` | «Под голо-дождём»: капли по траектории сверху вниз, брызги, стекание | ничего — шейдер |
| `holo_shimmer` | `always` | Тихая голограмма, глиттер, полоса глитча сверху вниз/снизу вверх, полупрозрачность | ничего — шейдер |
| `holo_style` | `always` | Палитра и манера голограммы для **всех** эффектов модели (без выключателя) | ничего — настройки |
| `holo_wireframe` | `always` | Полигональная сетка в цвет палитры, по ней проходит полоса света | ничего — шейдер |

- `deformation` — места считает сервис заранее; вы рисуете по дорожкам.
- `signal` — включаете вы, своим сигналом (погода, сцена, кнопка), и можете масштабировать его 0..1.
- `always` — если эффект у модели есть, он включён всегда, пока модель показана.

**Кто считает и кто настраивает** (решение 0031):

| Поле | Значение | Что это значит для приложения |
|---|---|---|
| `computed_by` | `service` | Сервис заранее посчитал, что нужно (дорожки, точки касания). Вы только скачиваете и рисуете. |
| `computed_by` | `app` | Шейдер и `settings` модели. Считаете вы, каждый кадр. |
| `customizable` | `false` | Пороги задал оператор — пользователю можно только включить/выключить. |
| `customizable` | `true` | `settings` модели — авторские умолчания; пользователь может менять их у себя и делиться. |

Сейчас: `holo_glitch` — `service` / `false`; `holo_rain`, `holo_shimmer`, `holo_style`, `holo_wireframe` — `app` / `true`.
Свои эффекты приложение может добавлять само (веб-просмотрщик добавляет «материализацию»).

### 6.1 Голо-глитч по багам анимации (`holo_glitch`)

```jsonc
"effects": [ {
  "effect_id": "holo_glitch",
  "settings": {
    "sensitivity": 0.5,     // с каких багов показывать (0 — только грубые, 1 — все артефакты)
    "strength": 0.5,        // насколько сильно
    "min_duration_s": 0.2,  // баг короче — не показывать
    "fade_s": 0.15,         // нарастание/затухание
    "radius_scale": 1,      // × радиус зон
    "style": "pixels",      // pixels | lines | mixed
    "contact": true,        // глитч при касании реальных объектов (6.2)
    "contact_margin_m": 0.01
  },
  "tracks": [ { "animation_id": "anim_walk", "url": "BASE/api/v1/effect-tracks/mdl_x/anim_walk", "content_hash": "sha256:…", "size_bytes": 2048 } ],
  "contact_points": { "url": "BASE/api/v1/contact-points/mdl_x", "content_hash": "sha256:…", "size_bytes": 70106, "point_count": 1500 }
} ]
```

Дорожка (`GET` по `tracks[].url`) — это сферы, привязанные к костям, и сила глитча на
каждый кадр клипа:

```jsonc
{ "format": "holo-effect-track", "version": 1, "effect": "holo_glitch",
  "model_id": "mdl_x", "animation_id": "anim_walk",
  "clips": [ { "clip": "Walk", "duration_s": 1.33, "fps": 15,
    "volumes": [ { "bone": "mixamorig:LeftLeg", "center": [0.01, -0.02, 0.0], "radius": 0.06,
                   "intensity": [0, 0, 0.3, 0.8, 1, 0.6, 0], "peak": 1, "reason": "collapse" } ] } ] }
```

Каждый кадр: центр сферы в мире = `мировая_матрица_кости × center`; сила — из
`intensity` с применёнными настройками. Нет дорожки для анимации — анализ ещё не готов
или сломать нечего: играйте без эффекта. Подробные формулы и шейдер — [mobile.html §8](./mobile.html).

### 6.2 Глитч при касании реального мира

Точки касания (`contact_points.url`) — ~1500 точек поверхности модели, привязанных к
костям. Каждый кадр вы двигаете их с костями, для каждой спрашиваете у AR расстояние до
реального мира (плоскости, LiDAR-сетка, карта глубины) и превращаете попавшие внутрь в
маленькие сферы глитча. Никаких предрасчётов про реальный объект — всё вживую.
Рецепты для ARKit — [mobile.html §9](./mobile.html).

### 6.3 Голо-дождь (`holo_rain`, по сигналу)

```jsonc
"settings": { "intensity": 0.35, "speed_m_s": 3, "streak_m": 0.12, "trickle": 0.5, "drop_px": 1 }
```

`intensity` × ваш сигнал: от пары капель (0) до ливня (1). Шейдер — [mobile.html §10](./mobile.html).

### 6.4 Голо-мерцание (`holo_shimmer`, всегда)

```jsonc
"settings": { "hologram": 0.3, "rim": 0.4, "flicker": 0.25, "glitter": 0.3, "glitter_px": 1,
              "sweep_every_s": 7, "sweep_height_m": 0.08, "sweep_speed_m_s": 1.2,
              "sweep_strength": 0.7, "sweep_direction": "down", "opacity": 1 }
```

`opacity < 1` — модель полупрозрачна **целиком**: сначала глубина, потом цвет (рецепт в
[mobile.html §11](./mobile.html)). Полоса всегда проходит модель от края до края.

### 6.5 Голо-стиль (`holo_style`) — один вид для всех эффектов

Приходит в `effects[]` модели вместе с любым включённым эффектом; своего выключателя у него
нет. Это **палитра и манера голограммы для всех эффектов модели** сразу: глитч на багах и при
касании, мерцание, дождь, сетка рисуются из него — и выглядят как одна голограмма.

```jsonc
"settings": { "color": "#63e6ff", "color2": "#ff4fd8", "tint": 0.6, "scanlines_per_m": 160,
              "scanline_strength": 0.5, "glow": 0.6, "pixel_px": 2 }
```

Глитч на багах — это та же голограмма, что и у всей модели, только целиком и «сбоящая»: те
же цвета и сканлинии, выпадающие строки и пиксели. Цвета в `params` определений
`holo_glitch`/`holo_rain`/`holo_shimmer` — лишь умолчания: побеждает `holo_style` модели.
Общие функции шейдера — [mobile.html §12](./mobile.html).

### 6.6 Голо-сетка (`holo_wireframe`, всегда)

```jsonc
"settings": { "opacity": 0.5, "color_mix": 0, "sweep_every_s": 5, "sweep_height_m": 0.15,
              "sweep_speed_m_s": 0.8, "sweep_glow": 0.8, "sweep_direction": "down" }
```

Полигональная сетка модели цветом палитры (`color_mix`: 0 — основной, 1 — второй;
`opacity` — по кривой: альфа рёбер `0.15 × opacity²`) и
проходящая по ней полоса света: подсвечивает рёбра, **не глитчит**. Положение полосы — та
же `sweepAt`, что у мерцания. Как рисовать — [mobile.html §13](./mobile.html).

### 6.7 Проверьте свою реализацию

`GET /api/v1/effects/holo_glitch/reference` — входы и выходы всей арифметики эффектов,
посчитанные кодом сервиса. Совпало до 4 знаков — на телефоне будет ровно как в консоли.

### 6.8 Пресеты эффектов (`effect_presets`)

Отдельно от эффектов моделей: **пресеты**, собранные в студии эффектов, которые оператор
вынес в AR-интерфейс приложения (решение 0034). Порядок списка — порядок в интерфейсе.

```jsonc
"effect_presets": [ {
  "id": "fxp_01J8…",          // стабилен между правками
  "name": "Сборка",
  "icon": "sparkle",          // ключ из набора иконок приложения; незнакомый — иконка по умолчанию
  "version": 4,               // растёт при каждой правке: кэшируйте по id + version
  "order": 0,
  "definition": {
    "trigger": "place",       // always — пока модель показана; place — при постановке
    "duration_s": 2.5,        // 0 — бесконечно
    "loop": false,
    "layers": [               // 1..16 слоёв, рисуются по порядку
      { "type": "materialize", "speed": 1.2, "colors": ["#ff6a1a", "#ffd36b"],
        "alpha": { "ramp": [0, 1], "seconds": 1.5, "delay_s": 0, "loop": "once", "ease": "out" } },
      { "type": "glow", "enabled": true, "strength": { "pulse": [0.4, 1], "hz": 2 },
        "noise": { "flicker": [0, 0.3], "hz": 12 } }
    ]
  }
} ]
```

Параметр слоя — число, строка (до 64 символов), флаг, до четырёх цветов-строк или кривая:
`ramp` (от первого значения ко второму за `seconds`, с `delay_s`, `loop`: `once`/`loop`/`pingpong`,
`ease`: `linear`/`in`/`out`/`inout`), `pulse` (плавно между двумя значениями `hz` раз в секунду),
`flicker` (случайные скачки, около `hz` в секунду). Рисует пресет целиком приложение.

Сервис проверяет только форму, а не типы слоёв: **слой незнакомого `type` пропустите**.
Приложение, которое пресеты не рисует, может игнорировать всё поле — оно всегда есть, пустое — `[]`.

---

## 7. Кэш и заголовки

| Ответ | `Cache-Control` | Валидатор |
|---|---|---|
| `/catalog`, `/models`, `/animations`, `/rigs`, `/health` | `no-cache` | `ETag` каталога (`"c8s4"`) |
| `/files/…` | `public, max-age=31536000, immutable` | `ETag` = `content_hash` |
| `/effect-tracks/…`, `/contact-points/…` | `no-cache` | `ETag` по хэшу; `304` на `If-None-Match` |

CORS открыт (`Access-Control-Allow-Origin: *`), можно дергать из веба.

---

## 8. Рецепты

**Скачать всё для офлайна:**

```bash
curl -s BASE/api/v1/catalog?format=glb \
  | jq -r '.models[].files[].url, .animations[].files[].url' \
  | xargs -n1 curl -sO
```

**Что можно играть на модели:**

```bash
RIG=$(curl -s BASE/api/v1/models/MODEL_ID | jq -r .rig_id)
curl -s "BASE/api/v1/animations?rig_id=$RIG" | jq '.animations[] | {command, name}'
```

**Только проверенные оператором анимации модели:**

```bash
curl -s "BASE/api/v1/animations?model_id=MODEL_ID" | jq '.animations[].command'
```

---

## 9. Ограничения и честные оговорки

- USDZ сгенерирован, но на устройстве ещё не проверялся; GLB и FBX проверены сквозным путём.
- В USDZ один клип, привязанный к собственному скелету; накладывать отдельную анимацию на
  USDZ-модель на устройстве не проверялось.
- Эффекты описаны точными формулами и эталонами, но на реальном iPhone их не запускали.

## 10. Изменения

Новое поле может появиться в любой момент — игнорируйте незнакомое. Удалений и
переименований без предупреждения не бывает. `manifest_version` сменится только при
несовместимом изменении.

## 11. Это отдельный инстанс

Этот адрес — **отдельный, стабильный инстанс** для вашей работы: наша разработка его не
трогает. Контент в нём обновляется только когда владелец выпускает новый снимок; в этот
момент меняется `catalog_version`, а адрес остаётся прежним.

## 12. Если что-то не работает

| Симптом | Что проверить |
|---|---|
| Ничего не открывается | `BASE/api/v1/health`. Нет ответа — инстанс выключен или сменился адрес: спросите у владельца |
| Swagger белый | Обновите страницу; он полностью локальный, внешних CDN нет |
| `503` | Контент ещё не выпущен владельцем |
| Модель есть, анимация на ней не двигается | Разные `rig_id` — так и должно быть (раздел 5) |
| Файл не качается | Берите URL из каталога как есть; не собирайте руками |
| Каталог «не меняется» | Вы шлёте `If-None-Match` и получаете `304` — это значит «не менялся» |
