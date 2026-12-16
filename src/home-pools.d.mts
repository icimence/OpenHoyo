import type { HomeFeed } from "./api";

export function homePools(feed: HomeFeed, oversea: boolean, now?: number): HomeFeed["pools"];
export function poolExpiry(pools: HomeFeed["pools"], oversea: boolean, now?: number): number;
