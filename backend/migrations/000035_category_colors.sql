-- +goose Up
ALTER TABLE categories ADD COLUMN color VARCHAR(7) NOT NULL DEFAULT '#526174'
    CHECK (color ~ '^#[0-9A-Fa-f]{6}$');
UPDATE categories SET color = CASE slug
    WHEN 'architecture' THEN '#245bd6'
    WHEN 'museums' THEN '#863dcc'
    WHEN 'parks' THEN '#148345'
    WHEN 'monuments' THEN '#d33549'
    WHEN 'streets' THEN '#d97706'
    WHEN 'religious' THEN '#007f99'
    ELSE color END;

-- +goose Down
ALTER TABLE categories DROP COLUMN color;
