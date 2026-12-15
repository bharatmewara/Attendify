-- Migration 0020: Split Recharge plan target contribution (20%) vs incentive rules
-- For existing companies whose Recharge products (e.g., WhatsApp Meta Recharge,
-- RCS Recharge) do not yet configure target_percent / percent_of_target,
-- migrate them to:
--   - ₹0–₹5,000: flat ₹100 incentive + 20% target contribution
--   - ₹5,001+:   20% target contribution + 10% of target contribution as incentive

UPDATE company_incentive_rules cir
SET
  config = jsonb_set(
    cir.config,
    '{products}',
    (
      SELECT jsonb_agg(
        CASE
          WHEN (prod->>'name') ~* 'recharge'
            AND NOT EXISTS (
              SELECT 1
              FROM jsonb_array_elements(COALESCE(prod->'rules', '[]'::jsonb)) r
              WHERE r ? 'target_percent' OR r ? 'percent_of_target'
            )
          THEN jsonb_set(
            prod,
            '{rules}',
            '[
              {"mode":"set","min_price":0,"max_price":5000,"flat":100,"target_percent":0.20},
              {"mode":"set","min_price":5001,"target_percent":0.20,"percent_of_target":0.10}
            ]'::jsonb
          )
          ELSE prod
        END
      )
      FROM jsonb_array_elements(COALESCE(cir.config->'products', '[]'::jsonb)) prod
    )
  ),
  updated_at = NOW()
WHERE jsonb_typeof(cir.config->'products') = 'array'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(cir.config->'products') prod
    WHERE (prod->>'name') ~* 'recharge'
      AND NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(COALESCE(prod->'rules', '[]'::jsonb)) r
        WHERE r ? 'target_percent' OR r ? 'percent_of_target'
      )
  );
