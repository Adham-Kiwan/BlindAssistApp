// Expo reads app.json first, then this file. The Apple Team ID is personal, so it comes from
// apps/mobile/.env (ignored by git, D-095) instead of app.json. Expo loads that file by itself.
export default ({ config }) => ({
  ...config,
  ios: { ...config.ios, appleTeamId: process.env.APPLE_TEAM_ID },
});
