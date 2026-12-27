import { BlockList, isIP } from "node:net";

/** Whether an address is on the operators' list. An empty list is everybody. */
export function addressCheck(entries: readonly string[]): (address: string | undefined) => boolean {
  if (entries.length === 0) return () => true;

  const list = new BlockList();
  for (const entry of entries) {
    const [address = "", bits] = entry.split("/");
    const family = familyOf(address);
    if (bits === undefined) list.addAddress(address, family);
    else list.addSubnet(address, Number(bits), family);
  }
  return (address) => {
    if (address === undefined) return false;
    // How an IPv4 caller looks to a server listening on both.
    const plain = address.replace(/^::ffff:(?=\d+\.)/i, "");
    return isIP(plain) !== 0 && list.check(plain, familyOf(plain));
  };
}

const familyOf = (address: string): "ipv4" | "ipv6" => (isIP(address) === 6 ? "ipv6" : "ipv4");
