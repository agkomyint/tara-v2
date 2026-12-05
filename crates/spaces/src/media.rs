//! Which files a Space takes, judged by their bytes, and what is removed from pictures before they are kept:
//! where and when a photo was taken, and other notes inside the file.
use tara_db::{Error, Result, bad};

fn unreadable() -> Error {
    bad("This picture could not be read")
}

/// The type to serve it as. Nothing that a browser would run is accepted.
pub fn kind(name: &str, bytes: &[u8]) -> Result<&'static str> {
    let found = match bytes {
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, ..] => Some("image/png"),
        [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        [b'%', b'P', b'D', b'F', b'-', ..] => Some("application/pdf"),
        _ => None,
    };
    if let Some(found) = found {
        return Ok(found);
    }
    let text = std::str::from_utf8(bytes).is_ok() && !bytes.contains(&0);
    let ending = name.rsplit('.').next().unwrap_or_default().to_ascii_lowercase();
    match (text, ending.as_str()) {
        (true, "txt") => Ok("text/plain"),
        (true, "md") => Ok("text/markdown"),
        (true, "csv") => Ok("text/csv"),
        _ => Err(bad("A Space takes JPEG, PNG, GIF and WebP pictures, PDF, and text, Markdown or CSV files")),
    }
}

/// GIF and PDF are kept as they are.
pub fn strip(kind: &str, bytes: &[u8]) -> Result<Vec<u8>> {
    match kind {
        "image/jpeg" => jpeg(bytes),
        "image/png" => png(bytes),
        "image/webp" => webp(bytes),
        _ => Ok(bytes.to_vec()),
    }
}

/// The one thing kept from a photo's notes: which way up it is.
fn orientation(exif: &[u8]) -> Option<u16> {
    let tiff = exif.strip_prefix(b"Exif\0\0")?;
    let little = match tiff.get(..2)? {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let short = |at: usize| {
        let b: [u8; 2] = tiff.get(at..at.checked_add(2)?)?.try_into().ok()?;
        Some(if little { u16::from_le_bytes(b) } else { u16::from_be_bytes(b) })
    };
    let long = |at: usize| {
        let b: [u8; 4] = tiff.get(at..at.checked_add(4)?)?.try_into().ok()?;
        Some(if little { u32::from_le_bytes(b) } else { u32::from_be_bytes(b) })
    };
    let start = long(4)? as usize;
    let count = short(start)? as usize;
    (0..count)
        .filter_map(|n| start.checked_add(2 + n * 12))
        .find(|&at| short(at) == Some(0x0112))
        .and_then(|at| short(at + 8))
        .filter(|value| (2..=8).contains(value))
}

fn orientation_segment(value: u16) -> Vec<u8> {
    let mut out = vec![0xff, 0xe1, 0x00, 0x22];
    out.extend_from_slice(b"Exif\0\0MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01");
    out.extend_from_slice(&value.to_be_bytes());
    out.extend_from_slice(&[0; 6]);
    out
}

/// Drops the notes (Exif, XMP, IPTC, comments, extra pictures) and anything after the end of the image.
fn jpeg(bytes: &[u8]) -> Result<Vec<u8>> {
    let mut kept = Vec::with_capacity(bytes.len());
    let mut turned = None;
    let mut at = 2;
    loop {
        if *bytes.get(at).ok_or_else(unreadable)? != 0xff {
            return Err(unreadable());
        }
        let marker = *bytes.get(at + 1).ok_or_else(unreadable)?;
        if marker == 0xff {
            at += 1;
            continue;
        }
        if marker == 0xd9 {
            kept.extend_from_slice(&[0xff, 0xd9]);
            break;
        }
        let length = bytes.get(at + 2..at + 4).ok_or_else(unreadable)?;
        let length = u16::from_be_bytes([length[0], length[1]]) as usize;
        let end = at + 2 + length;
        let segment = bytes.get(at..end).filter(|_| length >= 2).ok_or_else(unreadable)?;
        let body = &segment[4..];
        match marker {
            0xe1 => turned = turned.or_else(|| orientation(body)),
            0xe2 if body.starts_with(b"MPF\0") => {}
            0xed | 0xfe => {}
            _ => kept.extend_from_slice(segment),
        }
        at = end;
        // After a scan header come the picture's own bytes, up to the next marker.
        if marker == 0xda {
            let from = at;
            loop {
                match bytes.get(at..at + 2) {
                    Some([0xff, next]) if !matches!(next, 0x00 | 0xd0..=0xd7 | 0xff) => break,
                    Some(_) => at += 1,
                    None => return Err(unreadable()),
                }
            }
            kept.extend_from_slice(&bytes[from..at]);
        }
    }
    let mut out = vec![0xff, 0xd8];
    if let Some(value) = turned {
        out.extend(orientation_segment(value));
    }
    out.extend(kept);
    Ok(out)
}

fn png(bytes: &[u8]) -> Result<Vec<u8>> {
    let mut out = bytes.get(..8).ok_or_else(unreadable)?.to_vec();
    let mut at = 8;
    loop {
        let header = bytes.get(at..at + 8).ok_or_else(unreadable)?;
        let length = u32::from_be_bytes([header[0], header[1], header[2], header[3]]) as usize;
        let name = &header[4..8];
        let end = at.checked_add(12).and_then(|n| n.checked_add(length)).ok_or_else(unreadable)?;
        let chunk = bytes.get(at..end).ok_or_else(unreadable)?;
        if !matches!(name, b"eXIf" | b"tEXt" | b"zTXt" | b"iTXt" | b"tIME") {
            out.extend_from_slice(chunk);
        }
        if name == b"IEND" {
            return Ok(out);
        }
        at = end;
    }
}

fn webp(bytes: &[u8]) -> Result<Vec<u8>> {
    let size = bytes.get(4..8).ok_or_else(unreadable)?;
    let size = u32::from_le_bytes([size[0], size[1], size[2], size[3]]) as usize;
    let all = bytes.get(..size.checked_add(8).ok_or_else(unreadable)?).ok_or_else(unreadable)?;
    let mut out = all.get(..12).ok_or_else(unreadable)?.to_vec();
    let mut at = 12;
    while at < all.len() {
        let header = all.get(at..at + 8).ok_or_else(unreadable)?;
        let length = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
        let end = at.checked_add(8 + (length & 1)).and_then(|n| n.checked_add(length)).ok_or_else(unreadable)?;
        let chunk = all.get(at..end).ok_or_else(unreadable)?;
        match &header[..4] {
            b"EXIF" | b"XMP " => {}
            b"VP8X" => {
                let from = out.len();
                out.extend_from_slice(chunk);
                // The flags that say notes follow.
                if let Some(flags) = out.get_mut(from + 8) {
                    *flags &= !0x0c;
                }
            }
            _ => out.extend_from_slice(chunk),
        }
        at = end;
    }
    let size = (out.len() - 8) as u32;
    out[4..8].copy_from_slice(&size.to_le_bytes());
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn segment(marker: u8, body: &[u8]) -> Vec<u8> {
        let mut out = vec![0xff, marker];
        out.extend_from_slice(&((body.len() + 2) as u16).to_be_bytes());
        out.extend_from_slice(body);
        out
    }

    fn holds(all: &[u8], part: &[u8]) -> bool {
        all.windows(part.len()).any(|window| window == part)
    }

    #[test]
    fn a_photo_loses_its_notes_but_not_which_way_up_it_is() {
        let mut exif = b"Exif\0\0II\x2a\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0".to_vec();
        exif.extend_from_slice(b"GPS-SECRET");
        let mut photo = vec![0xff, 0xd8];
        photo.extend(segment(0xe1, &exif));
        photo.extend(segment(0xfe, b"home address"));
        photo.extend(segment(0xdb, b"tables"));
        photo.extend(segment(0xda, b"scan"));
        photo.extend_from_slice(&[1, 2, 0xff, 0x00, 3, 0xff, 0xd0, 4, 0xff, 0xd9]);
        photo.extend_from_slice(b"EXTRA-PICTURE-WITH-GPS");
        let out = strip("image/jpeg", &photo).unwrap();
        for gone in [&b"GPS-SECRET"[..], b"home address", b"EXTRA"] {
            assert!(!holds(&out, gone));
        }
        assert!(holds(&out, b"tables") && out.ends_with(&[1, 2, 0xff, 0x00, 3, 0xff, 0xd0, 4, 0xff, 0xd9]));
        // The new first segment: marker, length, then the Exif that is left.
        assert_eq!(orientation(&out[6..]), Some(6));
        assert!(strip("image/jpeg", &[0xff, 0xd8, 0xff, 0xda, 0, 2, 9]).is_err());
    }

    #[test]
    fn png_and_webp_lose_their_notes() {
        let chunk = |name: &[u8], body: &[u8]| [&(body.len() as u32).to_be_bytes()[..], name, body, &[0; 4]].concat();
        let png = [
            &b"\x89PNG\r\n\x1a\n"[..],
            &chunk(b"IHDR", b"head"),
            &chunk(b"eXIf", b"GPS"),
            &chunk(b"tEXt", b"who"),
            &chunk(b"IEND", b""),
            b"tail",
        ]
        .concat();
        let out = strip("image/png", &png).unwrap();
        assert!(holds(&out, b"head") && !holds(&out, b"GPS") && !holds(&out, b"who") && !holds(&out, b"tail"));

        let part = |name: &[u8], body: &[u8]| [name, &(body.len() as u32).to_le_bytes(), body, &[0u8; 1][..body.len() & 1]].concat();
        let inside = [
            &b"WEBP"[..],
            &part(b"VP8X", &[0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
            &part(b"VP8 ", b"pixels"),
            &part(b"EXIF", b"GPS"),
        ]
        .concat();
        let webp = [&b"RIFF"[..], &(inside.len() as u32).to_le_bytes(), &inside].concat();
        let out = strip("image/webp", &webp).unwrap();
        assert!(holds(&out, b"pixels") && !holds(&out, b"GPS"));
        assert_eq!(out[20], 0);
        assert_eq!(u32::from_le_bytes(out[4..8].try_into().unwrap()) as usize, out.len() - 8);
    }

    #[test]
    fn the_bytes_decide_the_type() {
        assert_eq!(kind("a.txt", &[0xff, 0xd8, 0xff, 0]).unwrap(), "image/jpeg");
        assert_eq!(kind("a.md", b"# hi").unwrap(), "text/markdown");
        for (name, bytes) in [("a.html", &b"<script>"[..]), ("a.svg", b"<svg/>"), ("a.png", b"not a png"), ("a.txt", b"a\0b")] {
            assert!(kind(name, bytes).is_err(), "{name}");
        }
    }
}
