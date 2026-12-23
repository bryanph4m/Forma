/** Hevy's title as a guide file name: "Bicep Curl (Dumbbell)" → "bicep-curl-dumbbell". One video per exact title. */
export const guideSlug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The guide video's content hash, if this exercise has one (public/guides, listed at build time). */
export const guideVersion = (title: string): string | undefined => __GUIDES__[guideSlug(title)];
