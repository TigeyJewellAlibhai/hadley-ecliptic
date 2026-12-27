import { call } from "../native.js";
export const networkInterfaces = () => ({ all: call("addresses").map((address) => ({ address, family: "IPv4", internal: false })) });
