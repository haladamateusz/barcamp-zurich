ALTER TABLE talks ADD COLUMN company_name TEXT
    CHECK (company_name IS NULL OR length(trim(company_name)) BETWEEN 1 AND 120);
