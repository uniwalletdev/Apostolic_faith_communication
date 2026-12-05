// Starting data, taken from the public pages of apostolicfaith.org.uk
// ("Our Churches", menu and programme pages, checked 30 Nov 2026).
// Admins can edit everything in the back office after the first run.

export interface SeedLocation {
  code: string;
  name: string;
  kind: "hq" | "church" | "group" | "european_group";
  address: string;
  email: string;
  phone: string;
  country?: string;
  meetingNote?: string;
  timezone?: string;
}

export const LOCATIONS: SeedLocation[] = [
  { code: "BEXLEY", name: "Bexley (Western Europe HQ)", kind: "hq", address: "13 Penhill Road, Bexley, Kent DA5 3EP", email: "bexley@apostolicfaith.org.uk", phone: "+44 (0) 207 639 8897" },
  { code: "PECKHAM", name: "Peckham", kind: "church", address: "95 Fenham Road, Peckham, London SE15 1AE", email: "peckham@apostolicfaith.org.uk", phone: "+44 (0) 207 639 8897" },
  { code: "MANCHESTER", name: "Manchester", kind: "church", address: "92-98 Wheeler Street, Higher Openshaw, Manchester M11 1DU", email: "manchester@apostolicfaith.org.uk", phone: "+44 (0) 161 370 2201" },
  { code: "BIRMINGHAM", name: "Birmingham", kind: "church", address: "Monk Road, Ward End, Birmingham B8 2TS", email: "birmingham@apostolicfaith.org.uk", phone: "+44 (0) 121 328 3032" },
  { code: "CRANFIELD", name: "Cranfield", kind: "church", address: "High Street, Cranfield, Bedford MK43 0DP", email: "cranfield@apostolicfaith.org.uk", phone: "+44 (0) 7787 802918" },
  { code: "ABERDEEN", name: "Aberdeen", kind: "church", address: "Old Skene Road, Kingswells, Aberdeen AB15 8QA", email: "aberdeen@apostolicfaith.org.uk", phone: "+44 (0) 7772 383001" },
  { code: "GLASGOW", name: "Glasgow", kind: "group", address: "Lagoon Leisure Centre, Paisley, Glasgow PA1 1NB", email: "glasgow@apostolicfaith.org.uk", phone: "+44 7424 790369", meetingNote: "Sundays 10:30am" },
  { code: "SUSSEX", name: "Sussex", kind: "group", address: "St Andrew's Church Hall, 360-362 Seaside, Eastbourne BN22 7RY", email: "adeakerejola@apostolicfaith.org.uk", phone: "+44 7485 009423" },
  { code: "MEDWAY", name: "Medway", kind: "group", address: "St Lukes Methodist Church, City Way, Rochester ME1 2BQ", email: "earamide@apostolicfaith.org.uk", phone: "+44 7809 623709" },
  { code: "EDINBURGH", name: "Edinburgh", kind: "group", address: "Wester Hailes High School, 5 Murrayburn Drive, Edinburgh EH14 2SU", email: "debbie.olorunsaiye@apostolicfaith.org.uk", phone: "+44 7795 363354", meetingNote: "Sundays 11am-2pm" },
  { code: "COVENTRY", name: "Coventry", kind: "group", address: "The Venue, Finham Park School, Coventry CV3 6EA", email: "muyiwa@apostolicfaith.org.uk", phone: "+44 7378 681777" },
  { code: "LEICESTER", name: "Leicester", kind: "group", address: "Barley Croft Primary School, Leicester LE4 0UT", email: "stan@apostolicfaith.org.uk", phone: "+44 7846 896909", meetingNote: "Sundays 10:30am" },
  { code: "BRISTOL", name: "Bristol / Cardiff", kind: "group", address: "1 Rock Lane, Stoke Gifford, Bristol BS34 8PF", email: "thomas@apostolicfaith.org.uk", phone: "+44 7868 706429", meetingNote: "Sundays 10am-2pm" },
  { code: "EASTLONDON", name: "East London", kind: "group", address: "Ripple Centre, 121-125 Ripple Road, Barking IG11 7FN", email: "jolayiwola@apostolicfaith.org.uk", phone: "+44 7850 464463" },
  { code: "PARIS", name: "Paris, France", kind: "european_group", address: "140 Rue Léon Geffroy, 94400 Vitry-sur-Seine, France", email: "patriciasossa@apostolicfaith.org.uk", phone: "+33 6 24 58 38 69", country: "France", meetingNote: "Sundays 10am-12:30pm", timezone: "Europe/Paris" },
  { code: "IRELAND", name: "Republic of Ireland", kind: "european_group", address: "St. Columba's Parish Centre, Church Road, Swords, County Dublin", email: "nikeadeyemi@apostolicfaith.org.uk", phone: "+353 87 295 7405", country: "Ireland", meetingNote: "Sundays 12-2pm", timezone: "Europe/Dublin" },
  { code: "GERMANY", name: "Germany", kind: "european_group", address: "Luisenstraße 1, 78464 Konstanz, Germany", email: "afcgermany@apostolicfaith.org.uk", phone: "+49 1573 7917 401", country: "Germany", meetingNote: "Sundays 10am", timezone: "Europe/Berlin" },
  { code: "SPAIN", name: "Spain", kind: "european_group", address: "Avda Pintor Pedro Cano 51, El Palmar, Murcia", email: "ybobo@apostolicfaith.org.uk", phone: "+34 632 371 213", country: "Spain", timezone: "Europe/Madrid" },
];

export const AUDIENCE_LISTS = [
  { key: "everyone", name: "Everyone", description: "All members who joined" },
  { key: "workers", name: "Workers", description: "Workers' prayer and meetings" },
  { key: "youth", name: "Youth", description: "Youth services, Youth Camp and updates" },
  { key: "sunday_school", name: "Sunday School families", description: "Parents and teachers: lessons and memory verses" },
  { key: "women", name: "Women", description: "Women's fellowship" },
  { key: "men", name: "Men", description: "Men's fellowship" },
  { key: "choir", name: "Choir and music", description: "Choir, music ministry and rehearsals" },
  { key: "young_at_heart", name: "Young @ Heart 65+", description: "Ministering to the elderly" },
  { key: "welfare", name: "Welfare", description: "Welfare team programmes and support" },
];

/** Features a location can switch on. */
export const MODULES = [
  { key: "whatsapp", name: "WhatsApp daily loop", description: "Free daily messages for members who tap" },
  { key: "calendar", name: "Phone calendar feed", description: "Subscribe once; alerts before every meeting" },
  { key: "website", name: "Website publishing", description: "News and events on apostolicfaith.org.uk" },
  { key: "facebook", name: "Facebook", description: "Posts and photos to the Facebook Page" },
  { key: "instagram", name: "Instagram", description: "Image posts to Instagram" },
  { key: "telegram", name: "Telegram", description: "Free channel for members who prefer it" },
  { key: "email", name: "Email", description: "Email to a list or distribution group" },
  { key: "memory_verse", name: "Memory verse", description: "Weekly key verse card from the Sunday School lesson" },
  { key: "live_alerts", name: "“We're live” alerts", description: "Alert members when the webcast starts" },
  { key: "prayer_requests", name: "Prayer requests", description: "Members send PRAY on WhatsApp; pastors see them privately" },
];

/** Modules switched on when a location is first created. */
export const DEFAULT_MODULES: Record<SeedLocation["kind"], string[]> = {
  hq: MODULES.map((m) => m.key),
  church: ["calendar"],
  group: ["calendar"],
  european_group: ["calendar"],
};
