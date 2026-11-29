# Toronto Cold Dip Map

**Live map: https://divelux.github.io/toronto-cold-dip-map/**

A small static web map, built on City of Toronto Open Data, for people who swim or dip in Lake Ontario:

- **Beaches.** Toronto's ten supervised beaches with the latest E. coli result (daily geometric mean across the sampling points), the season's record day by day, and the last staff observation (water and air temperature, waves, clarity, waterfowl).
- **How cold is the lake?** Median water temperature at each beach by month, from every staff observation in the dataset.
- **Warm up.** City recreation centres with an indoor pool or a sauna, with the latest Toronto Public Health SwimSafe inspection matched to each one and a link to the centre's City page for hours and drop-in swims.

> **Check current advisories. This is not safety advice.** Beach results come from water sampled a day or more earlier, and the City only samples in summer. Follow posted signs and Toronto Public Health.

![Map of the Toronto waterfront with beach and recreation centre markers](og-image.png)

## Data

All data comes from the [City of Toronto Open Data portal](https://open.toronto.ca/) through its CKAN API:

| Dataset | Publisher | Used for |
|---|---|---|
| [Toronto Beaches Water Quality](https://open.toronto.ca/dataset/toronto-beaches-water-quality/) | Toronto Public Health | E. coli results by sampling point |
| [Toronto Beaches Observations](https://open.toronto.ca/dataset/toronto-beaches-observations/) | Toronto Public Health | water temperature and daily conditions |
| [SwimSafe](https://open.toronto.ca/dataset/swimsafe/) | Toronto Public Health | pool and hot tub inspections |
| [Registered Programs and Drop In Courses Offering](https://open.toronto.ca/dataset/registered-programs-and-drop-in-courses-offering/) | Parks & Recreation | which centres have an indoor pool or a sauna |
| [Parks and Recreation Facilities](https://open.toronto.ca/dataset/parks-and-recreation-facilities/) | Parks & Recreation | location, address and City page of each centre |

Contains information licensed under the [Open Government Licence – Toronto](https://open.toronto.ca/open-data-licence/). This project is independent and is not made or endorsed by the City of Toronto.

## How it stays current

- When the page opens, it loads `data/snapshot.json` and then asks the CKAN API (`datastore_search`) for the newest beach results, observations and SwimSafe inspections. The portal's API sends no CORS headers, so these requests use CKAN's JSONP `callback` parameter. If the API cannot be reached, the page says so and shows the saved copy.
- `update.py` rebuilds `data/snapshot.json` from the API (Python 3 standard library only):

```sh
python3 update.py
```

## Method notes

- Beach result: geometric mean of the day's E. coli counts across a beach's sampling points. Colour bands (under 100, 100 to 199, 200 or more per 100 mL) only group the numbers; they are not the City's swim status.
- Lake temperature: median of daily staff readings per beach and month, months with at least 20 readings, readings outside 0 to 35 °C dropped as errors.
- SwimSafe matching: same house number and street word as the centre, or a SwimSafe facility within 130 m whose name shares a distinctive word with the centre's name. Unmatched centres are shown without an inspection.

## Run locally

Any static file server works, for example `python3 -m http.server` in this folder, then open http://localhost:8000/.

## Credits and licence

Code: MIT License, © 2026 DIVELUX Inc. Map library: [Leaflet](https://leafletjs.com) (BSD 2-Clause). Map tiles and map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).

[Made by DIVELUX](https://diveluxsaunahat.com/pages/sauna-tools)
