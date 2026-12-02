-- Purchases -> Inventory link.
-- A purchase can point at an inventory item (materials row). Saving it adds the
-- quantity to that item's stock; editing it adjusts the stock by the difference;
-- deleting it takes the quantity back off. Safe to re-run. Run it after `enterprise`.

ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS material_id bigint REFERENCES public.materials(id) ON DELETE SET NULL;
-- How much stock this purchase has added so far (what delete / edit must take back).
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS applied_qty integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS purchases_material_idx ON public.purchases (material_id);

CREATE OR REPLACE FUNCTION public.purchase_stock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m record;
  q integer;
BEGIN
  -- Take back what this purchase had added (update / delete).
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.material_id IS NOT NULL AND COALESCE(OLD.applied_qty, 0) <> 0 THEN
    UPDATE public.materials
       SET quantity = GREATEST(0, COALESCE(quantity, 0) - OLD.applied_qty)
     WHERE id = OLD.material_id;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  -- Add the (new) quantity (insert / update).
  IF NEW.material_id IS NULL THEN
    NEW.applied_qty := 0;
    RETURN NEW;
  END IF;

  q := GREATEST(0, COALESCE(NEW.quantity, 0));
  SELECT id, clinic_id, branch_id INTO m FROM public.materials WHERE id = NEW.material_id FOR UPDATE;
  IF NOT FOUND THEN
    NEW.material_id := NULL;
    NEW.applied_qty := 0;
    RETURN NEW;
  END IF;
  IF m.clinic_id IS DISTINCT FROM NEW.clinic_id THEN
    RAISE EXCEPTION 'That inventory item belongs to another clinic';
  END IF;
  IF m.branch_id IS NOT NULL AND NEW.branch_id IS NOT NULL AND m.branch_id <> NEW.branch_id THEN
    RAISE EXCEPTION 'That inventory item belongs to another branch';
  END IF;

  UPDATE public.materials SET quantity = COALESCE(quantity, 0) + q WHERE id = NEW.material_id;
  NEW.applied_qty := q;
  RETURN NEW;
END $$;

-- The name starts with "z" so it fires after set_branch_trg (triggers run in name order),
-- which means NEW.branch_id is already filled in on insert.
DROP TRIGGER IF EXISTS z_purchase_stock_trg ON public.purchases;
CREATE TRIGGER z_purchase_stock_trg
  BEFORE INSERT OR UPDATE OR DELETE ON public.purchases
  FOR EACH ROW EXECUTE FUNCTION public.purchase_stock();
