"""Apply src/data/card-product-overrides.json to the product list built by build-product-catalogue.py.

A patch for an id the scraper produced updates that product. A patch for an id it did not produce, and that
carries bank, region and name, is an override-only product: it is created from the patch (#910), so a rebuild
keeps it. Later patches for the same id update it like any other product.
"""
CREATE_KEYS = ('bank', 'region', 'name')


def apply_overrides(products, patches):
    for patch in patches:
        product = next((p for p in products if p['id'] == patch['id']), None)
        fields = {k: v for k, v in patch.items() if k != 'id'}
        if product:
            product.update(fields)
        elif all(patch.get(k) for k in CREATE_KEYS):
            products.append({'id': patch['id'], 'aliases': [patch['name']], 'currencies': [], 'rewardPrograms': [], **fields})
    return products
