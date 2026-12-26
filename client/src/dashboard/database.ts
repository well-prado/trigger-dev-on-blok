// The enums of the original's database the pages name.
const names = <T extends string>(...values: T[]) => Object.fromEntries(values.map((v) => [v, v])) as { [K in T]: K };

export const RuntimeEnvironmentType = names("PRODUCTION", "STAGING", "DEVELOPMENT", "PREVIEW");
export type RuntimeEnvironmentType = keyof typeof RuntimeEnvironmentType;
