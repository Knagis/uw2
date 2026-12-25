// A certificate for https on this machine, signed by itself. Browsers warn about it once, and then give the page what they give only to safe addresses:
// shared memory and the sound thread. It stays in .certificate/ (not in git), so that the browser's exception stays valid, too.
import { X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

const FOLDER = join(import.meta.dirname, "../.certificate");
const DAYS = 825; // some browsers accept no more
const DAY = 24 * 60 * 60 * 1000;

export interface Certificate {
    /** Both as PEM, for node:https. */
    readonly cert: string;
    readonly key: string;
}

/** Is it for all of these IP addresses, and still valid tomorrow? */
function isGood({ cert }: Certificate, addresses: readonly string[]): boolean {
    const read = new X509Certificate(cert);
    return read.validToDate.getTime() > Date.now() + DAY && addresses.every((address) => read.checkIP(address) !== undefined);
}

async function make(addresses: readonly string[]): Promise<Certificate> {
    await import("reflect-metadata"); // x509 doesn't work without it
    const { ExtendedKeyUsage, ExtendedKeyUsageExtension, PemConverter, SubjectAlternativeNameExtension, X509CertificateGenerator } = await import("@peculiar/x509");
    const algorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
    const keys = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
    const cert = await X509CertificateGenerator.createSelfSigned({
        name: "CN=Uncharted Waters 2",
        notBefore: new Date(Date.now() - DAY), // the clock of another device may be a little behind
        notAfter: new Date(Date.now() + (DAYS - 1) * DAY),
        signingAlgorithm: algorithm,
        keys,
        extensions: [
            new SubjectAlternativeNameExtension([
                ...["localhost", hostname()].map((value) => ({ type: "dns", value }) as const),
                ...addresses.map((value) => ({ type: "ip", value }) as const),
            ]),
            new ExtendedKeyUsageExtension([ExtendedKeyUsage.serverAuth]),
        ],
    });
    return { cert: cert.toString("pem"), key: PemConverter.encode(await crypto.subtle.exportKey("pkcs8", keys.privateKey), PemConverter.PrivateKeyTag) };
}

/** The certificate for these IP addresses. Makes a new one if there is none, or if an address has changed. */
export async function certificate(addresses: readonly string[], folder = FOLDER): Promise<Certificate> {
    const [cert, key] = [join(folder, "cert.pem"), join(folder, "key.pem")];
    if (existsSync(cert) && existsSync(key)) {
        const kept = { cert: readFileSync(cert, "utf8"), key: readFileSync(key, "utf8") };
        if (isGood(kept, addresses)) {
            return kept;
        }
    }
    const made = await make(addresses);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(cert, made.cert);
    writeFileSync(key, made.key, { mode: 0o600 });
    console.log(`new certificate for localhost, ${[hostname(), ...addresses].join(", ")}: the browser will ask once whether to trust it`);
    return made;
}
