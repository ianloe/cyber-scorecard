import rawFramework from "../../framework.json";

export type ItemSet = "core" | "ai";

export interface FrameworkItem {
  id: string;
  set: ItemSet;
  component: string;
  question: string;
}

export interface FrameworkDimension {
  id: string;
  number: number;
  name: string;
  items: FrameworkItem[];
}

export interface FrameworkData {
  frameworkId: string;
  frameworkVersion: string;
  title: string;
  scale: Record<"1" | "2" | "3" | "4" | "5", string>;
  dimensions: FrameworkDimension[];
}

export const FRAMEWORK: FrameworkData = rawFramework as FrameworkData;

export const DIMENSION_BY_ID: ReadonlyMap<string, FrameworkDimension> = new Map(
  FRAMEWORK.dimensions.map((d) => [d.id, d])
);

export interface IndexedItem {
  dimension: FrameworkDimension;
  item: FrameworkItem;
}

export const ITEM_BY_ID: ReadonlyMap<string, IndexedItem> = new Map(
  FRAMEWORK.dimensions.flatMap((dimension) =>
    dimension.items.map((item) => [item.id, { dimension, item }] as const)
  )
);

export const ALL_ITEM_IDS: readonly string[] = Array.from(ITEM_BY_ID.keys());
