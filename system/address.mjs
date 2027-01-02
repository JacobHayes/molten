// Where things are, for every part of Quicksilver that asks the node or the gateway for something.
//
// An app's address at the node is `<tenant>/<name>`. A forge is a tenant, whose name is the forge's id, so an app of a
// forge is `<forge>/<name>` and has the name alone in its own forge. What an install has one of is in the tenant
// `system`: Quicksilver's own automaton (`quicksilver.blood`), and the one with the ways of signing webhooks
// (`webhooks/`).

/** The tenant of what an install has one of. No forge has this id. */
export const SYSTEM_TENANT = "system";
/** The name of Quicksilver's own automaton there. */
export const SYSTEM = "quicksilver_system";

/** The name of the automaton there that lends apps what checks webhooks: `verifier: "system/webhooks.github"`. */
export const WEBHOOKS = "webhooks";

/** What a forge's id has to be, since it is the name of its tenant. */
export const isForgeId = (id) => /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) && id !== SYSTEM_TENANT;

/** The tenant that a forge is. `""` stands for no forge, which is where Quicksilver's own automaton is. */
export const tenantOf = (forge) => forge || SYSTEM_TENANT;

/** An app at the node, at the gateway's API, and where the gateway has its pages (`ui/`, `pages/<page>`) and sockets (`ws/...`). */
export const atNode = (forge, app) => `/tenants/${tenantOf(forge)}/automatons/${app}`;
export const atGateway = (forge, app) => `/api/tenants/${tenantOf(forge)}/automatons/${app}`;
/** What is asked of all the apps of a forge at once. */
export const atForge = (forge) => `/api/tenants/${forge}`;
export const atPages = (forge, app) => `/tenants/${tenantOf(forge)}/apps/${app}`;

/** Quicksilver's own automaton, at the node and at the gateway. */
export const OWN_AT_NODE = atNode("", SYSTEM);
export const OWN_AT_GATEWAY = atGateway("", SYSTEM);

/** The list of a forge's people, as a grant to an app names it (`{ "members": ... }`). */
export const peopleOf = (forge) => `${SYSTEM_TENANT}/${SYSTEM}/Forge/${forge}.members`;
/** The record that says who outside a forge gets into an app of it, and the list of them, as such a grant names it. */
export const shareOf = (forge, app) => `${forge}.${app}`;
export const guestsOf = (forge, app) => `${SYSTEM_TENANT}/${SYSTEM}/Share/${shareOf(forge, app)}.people`;
/** Quicksilver's own programs, which every app lets in with what their tokens say they are. */
export const PROGRAMS = `${SYSTEM_TENANT}/${SYSTEM}/Install/main.programs=program`;
/** The owners of the server, as a grant to an app names them (`{ "listed": ... }`): each has the role `server_owner` there, where the app has one. */
export const SERVER_OWNERS = `${SYSTEM_TENANT}/${SYSTEM}/Install/main.owners=server_owner`;

/** What a map of a record's has for a name that somebody else chose, which may be "constructor". */
export const entryOf = (map, name) => (map && Object.hasOwn(map, name) ? map[name] : undefined);

/** The app that a forge (its record's fields) uses for what an app can provide, like "files": "" where none does. */
export const providerOf = (fields, what) => (fields?.apps?.includes(fields.providers?.[what]) ? fields.providers[what] : "");
