module.exports = {
  preset: "jest-expo",
  testMatch: ["**/__tests__/**/*.test.{ts,tsx}"],
  moduleNameMapper: {
    "^@kavach/shared-types$": "<rootDir>/../../packages/shared-types/src/index.ts",
    "^(\\.{1,2}/.*)\\.js$": "$1"
  }
};
