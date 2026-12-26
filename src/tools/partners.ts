import {
  api,
  enc,
  list,
  oidSchema,
  out,
  projectRef,
  projectShape,
  tool,
} from "./define.js";

export const partnerTools = [
  tool({
    name: "quire.getPartner",
    title: "Get external team",
    description: "Get one external team (partner).",
    kind: "read",
    input: { oid: oidSchema.describe("External team OID.") },
    output: out.record,
    run: (args, client) => api(client, "GET", `/partner/${enc(args.oid)}`),
  }),
  tool({
    name: "quire.listPartners",
    title: "List external teams",
    description: "List the external teams (partners) of a project.",
    kind: "read",
    input: projectShape,
    output: list(out.record),
    run: (args, client) =>
      api(client, "GET", `/partner/list/${projectRef(args)}`),
  }),
];
