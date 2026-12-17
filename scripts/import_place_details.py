"""Run python3 scripts/import_place_details.py minsk.csv with the exported Минск tab before building mobile."""
import csv
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit

folder = Path(__file__).resolve().parents[1] / "mobile/src/places"
catalog = json.loads((folder / "minsk.json").read_text())
keys = {p["name"]: p["city"] + "/" + p["slug"] for p in catalog}
result = {}
with open(sys.argv[1], encoding="utf-8-sig", newline="") as source:
    rows = csv.reader(source)
    header = next(rows)
    if header[5:7] != ["Подробная информация", "Сайт достопримечательности"]:
        raise ValueError("Проверьте столбцы F и G")
    for row in rows:
        if not any(row):
            continue
        key = keys[row[0].strip()]
        if key in result:
            raise ValueError("Повтор места: " + key)
        story, website = (row + ["", ""])[5:7] if len(row) >= 5 else ("", "")
        website = website.strip()
        url = urlsplit(website)
        if website and (url.scheme not in ("http", "https") or not url.hostname or url.username is not None):
            raise ValueError("Проверьте ссылку: " + key)
        result[key] = {"story": story.strip(), "website": website}
if len(result) != len(catalog):
    raise ValueError("В таблице отсутствуют места")
(folder / "details.json").write_text(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
