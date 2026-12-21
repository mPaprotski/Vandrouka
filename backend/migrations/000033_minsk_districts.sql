-- +goose Up
SET LOCAL lock_timeout = '5s';
-- OSM coordinates (ODbL), see place-cards.json for individual source links.
-- Reject conflicting slugs so rollback never removes a pre-existing place.
CREATE TEMP TABLE districts_33 ON COMMIT DROP AS
SELECT * FROM jsonb_to_recordset($districts$
[
  {
    "slug": "trostenets-gates",
    "name": "Врата памяти",
    "lat": 53.8351962,
    "lon": 27.7035874,
    "category": "monuments",
    "summary": "Скульптурная композиция у входа в мемориал «Тростенец».",
    "story": "Фигуры людей вписаны в створки ворот. Здесь вспоминают жертв нацистского лагеря смерти Малый Тростенец. Остановитесь у входа и почтите их память в тишине.",
    "minutes": 10
  },
  {
    "slug": "trostenets-wagon",
    "name": "Мемориальный вагон в Тростенце",
    "lat": 53.8375682,
    "lon": 27.70539,
    "category": "monuments",
    "summary": "Железнодорожный вагон на территории мемориального комплекса.",
    "story": "Вагон напоминает о людях, депортированных в Минск во время Холокоста. Маршрут проходит у экспоната и не предполагает посещения музея внутри.",
    "minutes": 10
  },
  {
    "slug": "sukharevo-family",
    "name": "Семейный сквер",
    "lat": 53.8901182,
    "lon": 27.4336407,
    "category": "parks",
    "summary": "Зелёный уголок Сухарево у лесопарка Медвежино.",
    "story": "Начните с дорожек сквера и посмотрите, как меняется пейзаж на границе жилых кварталов и леса. Здесь удобно сделать небольшую остановку во время семейной прогулки.",
    "minutes": 20
  },
  {
    "slug": "medvezhino",
    "name": "Лесопарк Медвежино",
    "lat": 53.8904274,
    "lon": 27.4547461,
    "category": "parks",
    "summary": "Лесные дорожки у кварталов Сухарево.",
    "story": "Сверните с городской улицы на лесную дорожку. Пройдите немного вглубь и прислушайтесь, как за деревьями стихает шум транспорта.",
    "minutes": 20
  },
  {
    "slug": "luzhok",
    "name": "Сквер «Лужок»",
    "lat": 53.8839741,
    "lon": 27.6696793,
    "category": "parks",
    "summary": "Небольшой сквер для короткой прогулки в районе Ангарской.",
    "story": "Остановитесь на краю сквера и выберите дорожку через зелёную часть квартала. На обратном пути можно посмотреть, как деревья обрамляют соседние дома.",
    "minutes": 20
  },
  {
    "slug": "angarskaya-forest",
    "name": "Лесопарк Ангарская-2",
    "lat": 53.8753705,
    "lon": 27.6875414,
    "category": "parks",
    "summary": "Участок леса рядом с жилыми кварталами Ангарской.",
    "story": "Здесь можно пройти часть пути под кронами деревьев. Держитесь основных троп, чтобы не повредить лесную подстилку и молодую поросль.",
    "minutes": 20
  },
  {
    "slug": "novinki-convent",
    "name": "Свято-Елисаветинский монастырь",
    "lat": 53.9557271,
    "lon": 27.5388027,
    "category": "religious",
    "summary": "Вид на монастырский ансамбль в Новинках со стороны улицы.",
    "story": "Рассмотрите силуэты куполов и сравните высоту храмов ансамбля. Для этой остановки достаточно остаться со стороны улицы Выготского. Расписание богослужений уточняйте отдельно.",
    "minutes": 10
  },
  {
    "slug": "novinki-ornament",
    "name": "Роспись «Орнамент»",
    "lat": 53.9599306,
    "lon": 27.5518926,
    "category": "monuments",
    "summary": "Уличное искусство в Новинках.",
    "story": "Посмотрите на ритм рисунка издалека, затем попробуйте выделить повторяющийся фрагмент орнамента. Оставайтесь на общедоступной дорожке.",
    "minutes": 10
  }
]
$districts$::jsonb) AS x(slug text,name text,lat float8,lon float8,category text,summary text,story text,minutes int);

INSERT INTO places(city_id,slug,name,summary,lat,lon,importance,visit_minutes,hours_known,price_known,verified_at,editorial)
SELECT (SELECT id FROM cities WHERE slug='minsk'),slug,name,summary,lat,lon,3,minutes,true,true,'2026-12-22',
       jsonb_build_object('story',story,'website','','schedule','Внешний осмотр','price','Бесплатно',
         'hours_detail','Только с общедоступных дорожек. Учитывайте местные ограничения.',
         'price_detail','Без посещения помещений.')
FROM districts_33;

CREATE TEMP TABLE added_33 ON COMMIT DROP AS
SELECT p.id, (SELECT id FROM categories WHERE slug=d.category) AS category_id
FROM places p JOIN districts_33 d USING (slug)
WHERE p.city_id=(SELECT id FROM cities WHERE slug='minsk');

INSERT INTO place_categories(place_id,category_id) SELECT id,category_id FROM added_33;
INSERT INTO ticket_prices(place_id,kind,amount) SELECT id,'free',0 FROM added_33;
INSERT INTO opening_hours(place_id,weekday,open_time,close_time)
SELECT id,day_no,'00:00','24:00' FROM added_33 CROSS JOIN generate_series(0,6) AS day_no;

-- +goose Down
-- Foreign keys prevent rollback if a user has recorded a visit.
DELETE FROM places WHERE city_id=(SELECT id FROM cities WHERE slug='minsk')
AND slug IN ('trostenets-gates','trostenets-wagon','sukharevo-family','medvezhino','luzhok','angarskaya-forest','novinki-convent','novinki-ornament');
