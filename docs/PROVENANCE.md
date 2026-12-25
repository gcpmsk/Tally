# Provenance — how the installer was checked

The installer in `installer/setup.exe` was **not modified in any way**. Only
copied, and later split into parts for hosting. This page records the checks
that were run on it, so anyone can repeat them.

## File facts (read from the PE headers)

| Field | Value |
| --- | --- |
| File name | `setup.exe` |
| Size | 72,449,288 bytes (69.09 MiB) |
| SHA-256 | `3364f1086a1a313e812ccad1a05d68b892bd83b1ba1dd0bdf7eb182a2fcec559` |
| Format | PE32 executable (GUI), Intel 80386, for MS Windows |
| Subsystem | Windows GUI |
| Sections | 7 (`.text`, `.rdata`, `.data`, `.vmp0`, `.vmp1`, `.reloc`, `.rsrc`) |
| ProductName | Tally |
| FileDescription | Tally Setup |
| FileVersion | 1.1.7.2.1 |
| CompanyName | Tally Solutions Pvt. Ltd. |
| LegalCopyright | Tally Solutions Pvt Ltd., 1988 |

Note the `.vmp0` / `.vmp1` sections — the installer is packed with a commercial
protector. That is normal for Tally installers, not a sign of tampering.

## Authenticode signature

The PE certificate table (data directory 4) starts at file offset `0x4515400`
and is 10,504 bytes long — it sits exactly at the end of the file.

```
$ openssl pkcs7 -inform DER -in tally_sig.der -print_certs -noout

subject=C = US, O = "DigiCert, Inc.", CN = DigiCert Trusted G4 Code Signing RSA4096 SHA384 2021 CA1
issuer =C = US, O = DigiCert Inc, OU = www.digicert.com, CN = DigiCert Trusted Root G4

subject=C = IN, ST = Karnataka, L = Bengaluru, O = Tally Solutions Pvt Ltd, CN = Tally Solutions Pvt Ltd
issuer =C = US, O = "DigiCert, Inc.", CN = DigiCert Trusted G4 Code Signing RSA4096 SHA384 2021 CA1
```

Signer certificate validity: **2025-03-12 → 2028-03-14**.

### The digest matches

An Authenticode digest is computed over the PE with a few rules: the optional
header checksum field is skipped, the certificate-table directory entry is
skipped, the header is hashed to `SizeOfHeaders`, and each section is hashed in
raw-file order; the certificate table itself is excluded.

Running that algorithm over this file gives:

```
computed SHA-256: 1e82573b078a35208da0b1502e29f7c7c6193d44772d508291586c14cf5e791d
signed   SHA-256: 1e82573b078a35208da0b1502e29f7c7c6193d44772d508291586c14cf5e791d
MATCH: True
```

That is the value stored inside the PKCS#7 SignedData (`SpcIndirectDataContent`).
It matching means the bytes on disk are exactly the bytes Tally Solutions signed —
the file is not a repack, not patched, and not modified after signing.

## The parts rebuild the same file

`npm run build` writes three parts. Joining them and hashing:

```
$ cat download/setup.exe.part01 download/setup.exe.part02 download/setup.exe.part03 > setup.exe
$ sha256sum setup.exe
3364f1086a1a313e812ccad1a05d68b892bd83b1ba1dd0bdf7eb182a2fcec559  setup.exe
$ cmp setup.exe installer/setup.exe && echo IDENTICAL
IDENTICAL
```

The browser does the same join and checks the same hash before saving the file.

## Checking it yourself on Windows

```powershell
Get-FileHash .\setup.exe -Algorithm SHA256
# 3364F1086A1A313E812CCAD1A05D68B892BD83B1BA1DD0BDF7EB182A2FCEC559

Get-AuthenticodeSignature .\setup.exe | Format-List
# Status  : Valid
# Signer  : CN=Tally Solutions Pvt Ltd, O=Tally Solutions Pvt Ltd, L=Bengaluru, ST=Karnataka, C=IN
```

On Windows, `Properties` → `Digital Signatures` → select the signer → `Details`
shows the same certificate chain.

## Where the file came from

The uploader supplied this `setup.exe` directly. The official download is:

<https://tallysolutions.com/download/>

If Tally publishes a newer release, the version will differ — this repo pins
`7.2.1` / `1.1.7.2.1` on purpose so the checksum in the manifest stays meaningful.
