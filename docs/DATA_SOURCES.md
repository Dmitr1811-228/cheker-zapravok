# Источники данных об АЗС и движок оценки статуса / Gas Station Data Sources & Operational Status Engine

Этот документ описывает, откуда система получает данные об автозаправочных станциях (АЗС), какие API поддерживаются «из коробки» и как работает 4-сигнальный движок определения реального статуса работы АЗС (`statusEngine.js`).

This document explains where gas station data comes from, which external APIs are supported, and how the 4-signal Operational Status Engine (`statusEngine.js`) determines whether a station is actually working.

---

## 1. Источники данных / Data Sources

### 1.1 OpenStreetMap Overpass API (Базовый бесплатный источник / Default Free Source)
- **Зеркала по умолчанию (последовательный fallback):**
  1. `https://maps.mail.ru/osm/tools/overpass/api/interpreter` (российское зеркало, проверено в РФ с HTTP 200)
  2. `https://overpass-api.de/api/interpreter`
  3. `https://overpass.kumi.systems/api/interpreter`
  (можно переопределить через `OVERPASS_ENDPOINT`)
- **Ключ API:** Не требуется / Not required.
- **Что даёт:**
  - Координаты (`node`, `way`, `relation` с `amenity=fuel`)
  - Название и бренд (`name`, `brand`, `operator`)
  - Адрес (`addr:city`, `addr:street`, `addr:housenumber`, `addr:full`)
  - График работы (`opening_hours`, например `24/7`, `Mo-Fr 08:00-20:00`)
  - Доступные виды топлива (`fuel:diesel`, `fuel:octane_92`, `fuel:octane_95`, `fuel:octane_98`, `fuel:lpg`, `fuel:electricity` и др.)
- **Ограничения:** Нет статуса «работает ли прямо сейчас» в реальном времени (только расписание), возможны rate-limit при частых запросах (в бэкенде используется кэширование в памяти на 5 минут).

### 1.2 Google Places API (New)
- **Переменная окружения:** `GOOGLE_PLACES_API_KEY`
- **Endpoint:** `https://places.googleapis.com/v1/places:searchNearby` (`includedTypes: ["gas_station"]`)
- **Что даёт:**
  - `businessStatus`: `OPERATIONAL`, `CLOSED_TEMPORARILY`, `CLOSED_PERMANENTLY`
  - `regularOpeningHours.openNow`
  - Точный адрес и название
- **Когда активируется:** Автоматически при наличии `GOOGLE_PLACES_API_KEY`. Если ключ не задан, адаптер пропускается с записью в лог (`debug`).

### 1.3 2GIS Catalog API
- **Переменная окружения:** `TWOGIS_API_KEY`
- **Endpoint:** `https://catalog.api.2gis.com/3.0/items` (`q=АЗС`, `type=branch`)
- **Что даёт:**
  - Актуальные данные по РФ и СНГ (координаты, адрес, график `is_24x7`, флаг закрытия `flags.is_closed`).
- **Когда активируется:** Автоматически при наличии `TWOGIS_API_KEY`.

### 1.4 Яндекс Карты / Заправки (Yandex Maps Search API)
- **Переменная окружения:** `YANDEX_API_KEY`
- **Endpoint:** `https://search-maps.yandex.ru/v1/` (`text=АЗС`, `type=biz`)
- **Что даёт:**
  - Организации АЗС в заданном радиусе, адреса, часы работы (`CompanyMetaData.Hours`).
- **Примечание:** Для получения информации о наличии конкретных марок топлива и оплаты с колонки в коммерческих проектах дополнительно используется партнёрский API Яндекс Заправок.

### 1.5 HERE Fuel Stations API & TomTom Search/Fuel API (Опционально / Future Adapters)
- **HERE:** `Fuel Stations` / `Discover` API (`fuelType`, часы работы, цены в поддерживаемых регионах).
- **TomTom:** `Search API (Category: Petrol Station)` + `EV/Fuel` расширения.
- Благодаря единому интерфейсу адаптеров в `backend/src/sources/externalAdapters.js`, их можно подключить аналогично адаптерам Google/2GIS/Yandex, возвращая нормализованный объект станции.

### 1.6 Проверенная доступность источников в РФ (`GET /api/sources/status`)
| Источник | Доступность в РФ | Требуется API-ключ | Примечание |
|---|---|---|---|
| **OSM Overpass (`maps.mail.ru`)** | ✅ Работает в РФ | Нет | Основное российское зеркало, работает «из коробки», fallback на `overpass-api.de` и `overpass.kumi.systems` |
| **2GIS Catalog API** | ✅ Работает в РФ | Да (`TWOGIS_API_KEY`) | Актуальные данные по Самарской области и РФ |
| **Яндекс Карты / Заправки** | ✅ Работает в РФ | Да (`YANDEX_API_KEY`) | Поиск организаций АЗС, расписание, адреса |
| **Google Places API (New)** | ⚠️ Ограничен в РФ | Да (`GOOGLE_PLACES_API_KEY`) | Ограничен в РФ из-за ограничений биллинга Google Cloud |
| **TomTom / HERE** | ⚠️ Ограничен в РФ | Да | Ограниченное покрытие и коммерческие ограничения в РФ |

### 1.7 Ограничение по региону: Самарская область (`samaraRegion.js`)
- Сервис работает строго в границах Самарской области: `lat ∈ [51.75, 54.70]`, `lon ∈ [47.90, 52.55]`.
- Координаты вне области отклоняются на `GET /api/stations/nearby` с кодом `400` (`Сервис работает только по Самарской области`), а агрегатор отфильтровывает внешние станции за пределами региона.
- Встроенные города в Web UI (`GET /`): Самара, Тольятти, Сызрань, Новокуйбышевск, Чапаевск, Жигулёвск, Кинель.

### 1.8 Рейтинг АЗС (`reportStore.js`, `aggregator.js`)
- Пользователи могут передавать опциональную оценку `rating` (от `1` до `5`) в `POST /api/stations/:id/report`.
- `aggregator.js` объединяет внешний рейтинг (если передан адаптером) и пользовательские оценки в поля `rating`, `ratingCount`, `ratingSource`.

---

## 2. Дедупликация и агрегация (`aggregator.js`)

Поскольку одна и та же АЗС может прийти одновременно из OSM, Google Places и 2GIS:
1. **Пространственно-именная дедупликация (`deduplicateStations`):** станции в радиусе **≤ 50 метров** со схожими нормализованными названиями (или ≤ 20 м при отсутствии/различии названий) объединяются в одну карточку.
2. **Обогащение полей:** недостающие поля (`address`, `openingHours`, `externalStatus`, `fuels`) дополняются из всех совпавших источников.
3. **Расчёт расстояния:** используется формула гаверсинусов (`haversineDistanceMeters`) от координат пользователя `(lat, lon)`.

---

## 3. 4-сигнальный движок статуса (`statusEngine.js`)

Функция `evaluateOperationalStatus({ openingHours, externalStatus, reports, now })` объединяет **4 сигнала** в итоговую оценку `score ∈ [-100, +100]` и возвращает:
- `status`: `"WORKING" | "PROBABLY_WORKING" | "UNKNOWN" | "PROBABLY_CLOSED" | "CLOSED"`
- `isWorking`: `boolean`
- `confidence`: `0..100`
- `reasons`: массив текстовых объяснений
- `lastReportedAt`, `reportCount`

### Сигналы / The 4 Signals:
1. **Внешний бизнес-статус (`externalStatus`):**
   - `OPERATIONAL`: `+45` баллов
   - `CLOSED_TEMPORARILY`: `-55` баллов
   - `CLOSED_PERMANENTLY`: `-90` баллов (и жёсткое ограничение сверху, чтобы случайные отчёты не «открыли» снесённую АЗС)
2. **Парсер расписания (`parseOpeningHours`):**
   - Поддерживает `24/7`, диапазоны дней (`Mo-Fr`, `Sa-Su`, `Mo-Su`), `off`/`closed`, а также ночные смены через полночь (например, `22:00-06:00` и `Mo-Fr 22:00-06:00` с проверкой вчерашнего дня).
   - Открыто сейчас: `+35` баллов.
   - Закрыто по расписанию: `-65` баллов (даже если `externalStatus === "OPERATIONAL"`, станция ночью не работает).
3. **Позитивные краудсорс-отчёты (`working`, `queue`):**
   - Отчёт `queue` (есть очередь) также считается подтверждением того, что АЗС работает.
   - Действуют в окне TTL **2 часа** (`REPORT_TTL_MS = 7200000 мс`) с линейным затуханием веса от `1.0` (свежий) до `0.1` (почти 2 часа).
4. **Негативные краудсорс-отчёты (`closed`, `no_fuel`):**
   - Сигнализируют о фактическом закрытии, отключении света или отсутствии топлива на работающей по расписанию АЗС.
   - Консенсус из 2+ свежих отчётов способен перекрыть `24/7` или `CLOSED_TEMPORARILY` (например, если АЗС внезапно закрылась или, наоборот, возобновила работу).

### Пороги классификации / Classification Thresholds:
| Score (`clampedScore`) | `status` | `isWorking` |
|---|---|---|
| `>= 60` | `WORKING` | `true` |
| `15 .. 59` | `PROBABLY_WORKING` | `true` |
| `-14 .. 14` (или нет сигналов) | `UNKNOWN` | `false` |
| `-59 .. -15` | `PROBABLY_CLOSED` | `false` |
| `<= -60` | `CLOSED` | `false` |
