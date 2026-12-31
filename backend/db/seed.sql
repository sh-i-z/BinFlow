-- BinFlow sample seed data for a FRESH database.
-- Safe to run on an existing database:
--   - `trucks` uses ON CONFLICT (truck_code) DO NOTHING (never overwrites existing trucks).
--   - `bins` only inserts starter rows when the `bins` table is empty.
-- Coordinates fall inside the New Delhi area used by `backend/src/simulator/cityGenerator.ts`.

INSERT INTO trucks (
    truck_code,
    capacity_kg,
    depot_latitude,
    depot_longitude,
    shift_duration_minutes,
    status
)
VALUES
    ('TRUCK-01', 1000.00, 28.6139, 77.2090, 480, 'available'),
    ('TRUCK-02', 1000.00, 28.6340, 77.2250, 480, 'available'),
    ('TRUCK-03', 1000.00, 28.6020, 77.1950, 480, 'available')
ON CONFLICT (truck_code) DO NOTHING;

INSERT INTO bins (name, latitude, longitude, fill_level, max_waste_capacity_kg)
SELECT v.name, v.latitude, v.longitude, v.fill_level, v.max_waste_capacity_kg
FROM (
    VALUES
        ('Bin 1',  28.6021, 77.1948, 92, 100.00),
        ('Bin 2',  28.6035, 77.1962, 64, 100.00),
        ('Bin 3',  28.6008, 77.1939, 28, 100.00),
        ('Bin 4',  28.6042, 77.1981, 77, 100.00),
        ('Bin 5',  28.6015, 77.2004, 45, 100.00),
        ('Bin 6',  28.6068, 77.2245, 86, 100.00),
        ('Bin 7',  28.6082, 77.2261, 55, 100.00),
        ('Bin 8',  28.6059, 77.2229, 95, 100.00),
        ('Bin 9',  28.6095, 77.2278, 34, 100.00),
        ('Bin 10', 28.6074, 77.2202, 71, 100.00),
        ('Bin 11', 28.6179, 77.2098, 88, 100.00),
        ('Bin 12', 28.6192, 77.2114, 49, 100.00),
        ('Bin 13', 28.6164, 77.2083, 97, 100.00),
        ('Bin 14', 28.6141, 77.2092, 62, 100.00),
        ('Bin 15', 28.6155, 77.2127, 19, 100.00),
        ('Bin 16', 28.6279, 77.2298, 83, 100.00),
        ('Bin 17', 28.6291, 77.2315, 74, 100.00),
        ('Bin 18', 28.6263, 77.2276, 51, 100.00),
        ('Bin 19', 28.6304, 77.2329, 90, 100.00),
        ('Bin 20', 28.6258, 77.2335, 38, 100.00),
        ('Bin 21', 28.6341, 77.1949, 81, 100.00),
        ('Bin 22', 28.6356, 77.1967, 67, 100.00),
        ('Bin 23', 28.6322, 77.1931, 22, 100.00),
        ('Bin 24', 28.6368, 77.1984, 94, 100.00),
        ('Bin 25', 28.6319, 77.1995, 58, 100.00),
        ('Bin 26', 28.6229, 77.1998, 79, 100.00),
        ('Bin 27', 28.6244, 77.2016, 41, 100.00),
        ('Bin 28', 28.6211, 77.1977, 85, 100.00),
        ('Bin 29', 28.6205, 77.2041, 31, 100.00),
        ('Bin 30', 28.6251, 77.2063, 69, 100.00)
) AS v(name, latitude, longitude, fill_level, max_waste_capacity_kg)
WHERE NOT EXISTS (SELECT 1 FROM bins);

-- Extend an existing starter database to 111 bins without changing or deleting
-- any existing rows. The name check makes this safe on every backend restart.
INSERT INTO bins (name, latitude, longitude, fill_level, max_waste_capacity_kg)
SELECT
    'Bin ' || n,
    28.6000 + ((n * 37 % 370) / 10000.0),
    77.1900 + ((n * 53 % 480) / 10000.0),
    20 + ((n * 17) % 76),
    100.00
FROM generate_series(31, 111) AS n
WHERE NOT EXISTS (
    SELECT 1 FROM bins b WHERE b.name = 'Bin ' || n
);
