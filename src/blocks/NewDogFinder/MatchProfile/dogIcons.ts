export const DOG_ICONS: readonly string[] = Array.from(
  { length: 12 },
  (_, i) => `/new-dog-finder/dogs/dog-${String(i + 1).padStart(2, '0')}.svg`,
)
