How the pictures in `data/pictures` were made. Kept for reference: the paths inside point to the folders they were run in, and nothing here is needed to build the app.

1. `1-stellarium.py` picks the deep-sky pictures that come with Stellarium, but only those whose free licence is stated in its CREDITS.md.
2. `2-panstarrs-grid.py`, `3-panstarrs-fetch.py` and `render2.py` make pictures of well-known objects missing from those, from the public Pan-STARRS1 survey on Amazon S3. In galaxies the colours only show the overall trend.
3. `4-pack.py` shrinks everything, wraps Stellarium's planet maps around a ball and writes `credits.json`.
