UPDATE venues
SET zip = coalesce(zip, '8004'),
    latitude = coalesce(latitude, 47.3792),
    longitude = coalesce(longitude, 8.5291)
WHERE title = 'LivingDocs' AND street = 'Tellstrasse 31' AND city = 'Zürich';
