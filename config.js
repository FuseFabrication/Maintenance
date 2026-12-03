// Fuse Asset Maintenance – settings.
// The publishable key is meant to be public: what each login can do is
// controlled by the database rules in supabase/schema.sql.
window.FUSE_CONFIG = {
  supabaseUrl: "https://zbipuxeqxfkdlopcnnva.supabase.co",
  supabaseKey: "sb_publishable_iEvKeqNRVkkfuy1Z4Xuscg_fpI9zxHu",

  // Shop time zone. Must match 'America/New_York' in supabase/schema.sql.
  timeZone: "America/New_York",

  // A tablet login signs itself out after this many minutes without a
  // tap or keypress, so the next person signs in as themselves.
  idleMinutes: 5,

  // A "Still there?" warning with a countdown shows this many seconds
  // before that sign-out. Any tap keeps the person signed in.
  idleWarnSeconds: 60,

  // Employee numbers sign in as <number>@<loginDomain> in Supabase Auth.
  loginDomain: "fuse.example.com"
};
