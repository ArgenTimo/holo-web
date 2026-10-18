# 02 — Текущее состояние

## Карта компонентов

| Компонент | Назначение | Статус | Качество | Источник |
|---|---|---|---|---|
| `shared/` — контракт, доменные типы, правила валидации, JSON Schema | Единый источник истины для каталога | **работает** | высокое: 160 тестов, схема генерируется из типов и сверяется тестом | `[ФАКТ: shared/src/*.ts, прогон 2026-09-26]` |
| `functions/src/api` — REST `/api/v1/{health,catalog,models/:id,animations,rigs,files}` | Отдача каталога телефону | **работает** локально | высокое: ETag/304 без запроса в БД, JSON-ошибки, `?format=` | `[ФАКТ: functions/src/api/app.ts]` |
| `functions/src/triggers` — `onObjectFinalized` | sha256 на сервере, `FileRef`, задача в очередь, защита от устаревшей загрузки | **работает** | высокое | `[ФАКТ: docs/STATUS.md §3]` |
| `functions/src/callable` — `publish`, `unpublish`, `saveEntity`, `deleteEntity`, `saveRig`, `regenerateOutputs`, `extractClips` | Операции оператора | **работает** | хорошее; проверка «оператора» = «любой вошедший» | `[ФАКТ: functions/src/callable/*.ts]` |
| `workers/converter` — очередь, Blender, архивы | Любой формат → канонический GLB | **работает** для `.blend/.glb/.fbx/.zip`; `.usdz` на входе теряет клипы | высокое: 53 проверки матрицы через живой сервис | `[ФАКТ: MORNING-REPORT.md «Форматы»]` |
| Экспорт USDZ | Выход для iOS | **выключен** (решение 0022), код оставлен | не проверен на устройстве | `[ФАКТ: docs/decisions/0022-usdz-disabled.md]` |
| `web/` — React + three.js | Консоль оператора: библиотека, загрузка, риги, карточка, просмотрщик | **частично**: собирается, тесты есть, **в браузере не проверялся** | среднее: `EntityDetail.tsx` 572 строки, `styles.css` 780 строк | `[ФАКТ: docs/STATUS.md §3 «Интерфейс»; MORNING-REPORT.md T6 «[предположение] внешний вид»]` |
| Просмотрщик (`web/src/viewer`) | Масштаб, скраббер, «немой клип», превью | **частично**: логика покрыта, визуально не проверен | — | `[ФАКТ: docs/STATUS.md «Просмотрщик»]` |
| `tools/seed`, `tools/blend2glb` | Учётка оператора, пример рига; отладка экспорта | **работает** по журналу | — | `[ФАКТ: docs/STATUS.md §2 S7]` |
| `scripts/red-proof.mjs` | Мутационная проверка: 103 мутации | **работает** | необычно сильная практика | `[ФАКТ: MORNING-REPORT.md]` |
| `scripts/emulator-snapshot.mjs`, `dev.sh`, `doctor.mjs` | Локальный стенд, снимки каждые 2 мин | **работает**, фоновый цикл не наблюдался вживую | — | `[ФАКТ: MORNING-REPORT.md T5]` |
| `ci/github-workflow.yml` | CI: `gate` + `full` | **только задумано**: лежит вне `.github/`, не запускался | — | `[ФАКТ: MORNING-REPORT.md T7]` |
| Мобильный клиент | Потребитель API | **не существует в совместимом виде** | — | `[ФАКТ: ../holo-app/Assets/App/Catalog/CatalogManifestParser.cs]` |
| Облачное развёртывание, `FileUrlStrategy: signed`, App Check, rate limit | Работа вне ноутбука | **только задумано** | — | `[ФАКТ: docs/07-security.md §7.2; docs/02 §2.4]` |
| Конвертация на macOS (Apple tools) | Альтернативный USDZ | **только интерфейс**, реализации нет | — | `[ФАКТ: docs/01-scope.md §1.4]` |
| Ретаргетинг анимаций | — | **сознательно отсутствует** | — | `[ФАКТ: docs/STATUS.md §6]` |

## Архитектура

Монорепозиторий на npm workspaces: `shared`, `functions`, `web`,
`workers/converter`, `tools/seed`. Всё запускается на Firebase Emulator Suite
(проект `demo-holo-web`). Blender — отдельный процесс-воркер: Cloud Functions не
умеют запускать Blender. Воркер забирает задачи из коллекции `conversionJobs` в
Firestore с арендой и одной повторной попыткой. Hosting проксирует `/api/**` в
функцию `api`, так что у всего один origin. Телефон не знает о Firebase: только
REST и URL, построенные из `PUBLIC_BASE_URL`.
`[ФАКТ: docs/02-architecture.md, firebase.json]`

```mermaid
flowchart LR
  subgraph Laptop["Ноутбук оператора (Firebase Emulator Suite)"]
    UI["web/ — React + three.js<br/>:5000 (Hosting)"]
    AUTH["Auth emulator :9099"]
    FS[("Firestore :8080<br/>rigs · models · animations<br/>conversionJobs · meta · audit")]
    ST[("Storage :9199<br/>drafts/ · published/v{n}/")]
    TRG["trigger onObjectFinalized<br/>sha256 → job"]
    CALL["callables<br/>publish · unpublish · save*"]
    API["api (Express)<br/>/api/v1/*"]
    CONV["workers/converter<br/>Node + Blender CLI"]
  end
  PHONE["Мобильное приложение<br/>(holo-app — несовместимо)"]

  UI -- login --> AUTH
  UI -- upload source --> ST
  UI -- draft fields --> FS
  ST -- finalize --> TRG --> FS
  CONV -- claim job --> FS
  CONV -- canonical GLB, outputs --> ST
  CONV -- metadata, validation --> FS
  UI -- publish --> CALL
  CALL -- copy → published/v{n} --> ST
  CALL -- status, version, catalog_version++ --> FS
  PHONE -- GET /catalog, /files --> API
  API --> FS
  API -- stream --> ST
```

**Оценка архитектуры** `[ВЫВОД]`, уверенность высокая:
- Сильные стороны: стабильный контракт в `shared` с генерируемой схемой;
  неизменяемые версии; URL строятся в одном месте (`FileUrlStrategy`); воркер
  отделён от функций; `--factory-startup` без autoexec в Blender
  (`workers/converter/src/blender.ts:61-63`); защита от гонок в очереди и триггере
  проверена тестами.
- Слабые стороны: модель данных (модели, анимации, риги) не совпадает с моделью
  `holo-app` (персонажи, наряды, позы). Прокси-отдача файлов через функцию годится
  только локально (`docs/02 §2.4`). Авторизация бинарная: вошёл = оператор.
  Firestore-правила разрешают вошедшему писать **любые** поля `models/*` и
  `animations/*`, включая `status` (`firestore.rules`, `web/src/lib/upload.ts:55,100`).

## Технологический стек и зависимости

| Пакет | Версия | Актуальная | Пометка |
|---|---|---|---|
| Node.js | 20.20.2, `engines: >=20 <21` | 24 LTS | ⚠️ **Node 20 — EOL с 30.04.2026** `[ВЫВОД: график Node.js]`. Для runtime Functions это вопрос времени |
| `firebase-admin` | 13.10 | 14.x | ⚠️ 9 moderate-уязвимостей транзитивно; v14 требует Node 22 `[ФАКТ: npm audit 2026-09-26; docs/decisions/0003]` |
| `firebase-functions` | 6.6 | 7.4 | привязан к admin 13 |
| `express` | 4.22 | 5.2 | допустимо |
| `firebase` (web) | 11.10 | 12.19 | в `functions` devDeps уже 12.19 — две мажорные версии в одном репо |
| `react` | 18.3 | 19.3 | допустимо, осознанно `[ФАКТ: 0003]` |
| `vite` / `vitest` | 7.3 / 4.1 | 8.3 / — | допустимо |
| `three` | 0.186.0 | 0.186.1 | актуально |
| `typescript` | 5.9.3 | 7.0.2 | осознанно `[ФАКТ: 0003]` |
| `@gltf-transform/core` | 4.5 | — | ок |
| Blender | 5.2.2 на машине; README требует 4.2+ | — | ⚠️ флаги экспорта проверены **только на 5.2.2** `[ФАКТ: docs/STATUS.md §9]` |
| Java 17+ | для эмуляторов | — | только dev |

`[ФАКТ: npm outdated 2026-09-26, package.json workspaces]`

## Тесты, CI/CD, инфраструктура, документация

**Тесты**, прогон `npm test` 2026-09-26 без запущенных эмуляторов, exit 0 `[ФАКТ]`:

| Пакет | Прошло | Пропущено |
|---|---|---|
| shared | 160 | 0 |
| functions | 141 | 24 (нужны эмуляторы) |
| web | 73 | 0 |
| workers/converter (с Blender) | 91 | 72 (матрица и эмуляторные) |
| **Итого** | **465** | **96** |

С эмуляторами по отчёту ночного прогона: 504 прошло, 59 пропущено; red-proof —
103/103 мутаций краснеют `[ФАКТ: MORNING-REPORT.md]`. Мутационный прогон в этой
диагностике не повторялся: он мутирует файлы, а правило задания — не менять код.
Тестов 6 534 строк на ~11 700 строк кода. Бинарных фикстур нет, 3D-файлы
строятся в коде (`workers/converter/test/support/build_character.py`).

**Слабое место тестов:** `web/` — 73 теста на ~5 300 строк, в основном чистая
логика (`human-status`, `clip-binding`). Компонентных и e2e-тестов UI нет.
`[ФАКТ: web/test/*]`

**CI/CD:** отсутствует. `ci/github-workflow.yml` написан, но не перенесён в
`.github/workflows`. Деплоя нет. `[ФАКТ]`

**Инфраструктура:** только локальный стенд. Данные в `.emulator-data/` (1,2 МБ),
снимки каждые 2 минуты. В корне лежит мусор, игнорируемый git:
`firestore-debug.log` 14 МБ и три пустые папки `firebase-export-*`. `[ФАКТ: du, git status --ignored]`

**Документация:** 3 376 строк, 13 разделов спецификации, 22 решения (ADR),
`MOBILE-INTEGRATION.md`, `STATUS.md`, `MORNING-REPORT.md`. Уровень выше обычного.
Каждое утверждение помечено «проверено / по журналу / предположение». `[ФАКТ]`

## Хронология активности

| Дата | Коммитов | Что | Источник |
|---|---|---|---|
| 2026-09-21 | 8 | Initial commit (автор `ArgenTimo`), S0–S3: каркас, контракт, данные, загрузка | `[ФАКТ: git log]` |
| 2026-09-22 00:27–01:18 | 7 | S3.5–S8: конвертер, просмотрщик, публикация, API, закалка | `[ФАКТ]` |
| 2026-09-22 15:03–21:49 | 5 | Исправления UI, удалённый доступ, `STATUS.md` | `[ФАКТ]` |
| 2026-09-22 22:01–23:53 | 18 | «Ночной прогон» T0–T8 (ИИ-агент): честные статусы, FBX, матрица, CI, упрощение UI | `[ФАКТ: .night/PLAN.md, LOG.md]` |
| 2026-09-23 15:57 | 1 | `feat: update .claude` — последнее изменение | `[ФАКТ]` |
| 2026-09-24 → 26 | 0 | Тишина | `[ФАКТ]` |

Проект построен **примерно за 30 часов календарного времени**, почти целиком
ИИ-агентами по заранее написанной спецификации. `[ВЫВОД: частота коммитов,
структура .night/, .claude/_disabled/agents/implementer.md]` Уверенность высокая.

Работа остановилась на ручной приёмке, которую агент выполнить не может: пароль в
форме, телефон. Главный вопрос MORNING-REPORT «Вливать ли ветку?» остался без ответа.

**Состояние веток** `[ФАКТ: git rev-parse]`:
- локальный `main` = `8e5b4f4` (18 коммитов); **`origin/main` = только Initial commit**;
- `night/2026-09-22` = `origin/night/2026-09-22` = `a52b14f`, на 19 коммитов впереди `main`.
  Резервная копия всей работы есть только на удалённой ночной ветке.

## Расхождения между документацией и кодом

| # | Документ говорит | Код / реальность | Источник |
|---|---|---|---|
| Р1 | «The catalog shape follows the holo-app manifest contract» | Ключи верхнего уровня и тип `catalog_version` не совпадают, парсер holo-app отвергнет ответ | `docs/00-index.md` п.4 vs `shared/src/catalog.ts:125-131`, `../holo-app/.../CatalogManifestParser.cs:40-52` |
| Р2 | «Mobile app — separate team» | Соседний репозиторий того же владельца | `docs/01-scope.md §1.2` · `[ВЫВОД]` |
| Р3 | README: «Blender 4.2+» | Проверено только на 5.2.2, CI фиксирует 5.2.2 | `README.md`, `docs/STATUS.md §9` |
| Р4 | `docs/02 §2.2`: страницы `RigList`, `RigDetail`, `ModelDetail`, `AnimationDetail` | Фактически `Rigs.tsx`, `EntityDetail.tsx`, отдельного экрана рига нет | `web/src/pages/` |
| Р5 | `docs/STATUS.md`: CI нет, `.claude/` не в git | CI-файл есть в `ci/`, `.claude/` добавлен в git коммитом `a52b14f` | `git ls-files .claude` |
| Р6 | `docs/01 §1.3`: `.usdz` — принимаемый входной формат | Принимается, но теряет все клипы, кроме одного | `MORNING-REPORT.md` таблица |
| Р7 | `docs/07 §7.1`: «Firestore — read and write only for authenticated users» | Верно, но правила не ограничивают **какие поля** клиент пишет: `status`, `version`, `publishedFiles` доступны | `firestore.rules` |

`STATUS.md` сам помечен как устаревший снимок, это честно. Истинное состояние —
`MORNING-REPORT.md` и код.
