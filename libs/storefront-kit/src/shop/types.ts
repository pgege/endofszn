export type Asset = {
  id?: string;
  preview: string;
  width?: number | null;
  height?: number | null;
  focalPoint?: { x: number; y: number } | null;
};

export type Price = { __typename: 'PriceRange'; min: number; max: number } | { __typename: 'SinglePrice'; value: number };

export type ProductSummary = {
  productId: string;
  name: string;
  slug: string;
  description: string;
  image: Asset | null;
  price: Price;
  currencyCode: string;
  inStock: boolean;
};

export type ProductOption = { id: string; code: string; name: string; groupId: string };

export type ProductVariant = {
  id: string;
  name: string;
  sku: string;
  price: number;
  priceWithTax: number;
  currencyCode: string;
  stockLevel: string;
  options: ProductOption[];
};

export type Product = {
  id: string;
  name: string;
  slug: string;
  description: string;
  featuredAsset: Asset | null;
  assets: Asset[];
  optionGroups: Array<{ id: string; code: string; name: string; options: Array<{ id: string; code: string; name: string }> }>;
  variants: ProductVariant[];
  collections: Array<{ id: string; name: string; slug: string }>;
};

export type Collection = {
  id: string;
  name: string;
  slug: string;
  description: string;
  featuredAsset: Asset | null;
};

export type OrderLine = {
  id: string;
  quantity: number;
  unitPriceWithTax: number;
  linePriceWithTax: number;
  featuredAsset: Asset | null;
  productVariant: { id: string; name: string; sku: string; product: { slug: string; name: string }; options: Array<{ name: string; groupId: string }> };
};

export type Order = {
  id: string;
  code: string;
  state: string;
  totalQuantity: number;
  subTotalWithTax: number;
  shippingWithTax: number;
  totalWithTax: number;
  currencyCode: string;
  lines: OrderLine[];
};

export type StoreInfo = { code: string; name: string; currencyCode: string };
