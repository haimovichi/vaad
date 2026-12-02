// The console now lives in app.html (one page, one menu). Old addresses keep working.
var m={'':'home',status:'home/all',import:'bank',apts:'people/apts',share:'more/share',users:'people/users',backup:'more/backup',buildings:'buildings/list',managers:'buildings/managers',people:'people/everyone'};
location.replace('app.html'+location.search+'#'+(m[location.hash.replace('#','')]||'home'));
