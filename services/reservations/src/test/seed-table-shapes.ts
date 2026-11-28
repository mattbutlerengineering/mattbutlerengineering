/**
 * Shapes the dev seed (`prisma/seed.ts`) writes, keyed by table name; extracted so a test can
 * parse them with `TableShapeMetadataSchema` (#10275). x/y are the table CENTRE (the editor's
 * Konva group sits at x/y and draws the table from -width/2, -height/2).
 */
export const SEED_TABLE_SHAPES_A = {
  "Table 1": { shape: "circle", width: 60, height: 60, x: 80, y: 80 },
  "Table 2": { shape: "circle", width: 60, height: 60, x: 80, y: 180 },
  "Table 3": { shape: "square", width: 60, height: 60, x: 280, y: 120 },
  "Booth A": { shape: "rectangle", width: 80, height: 50, x: 520, y: 100 },
  "Private Room": { shape: "rectangle", width: 120, height: 80, x: 600, y: 420 },
} as const;

export const SEED_TABLE_SHAPES_B = {
  "Lounge 1": { shape: "circle", width: 80, height: 80, x: 100, y: 100 },
  "Lounge 2": { shape: "circle", width: 80, height: 80, x: 100, y: 240 },
  "High Top 1": { shape: "circle", width: 50, height: 50, x: 400, y: 100 },
  "High Top 2": { shape: "circle", width: 50, height: 50, x: 400, y: 200 },
  "VIP Booth": { shape: "rectangle", width: 100, height: 60, x: 800, y: 150 },
} as const;
