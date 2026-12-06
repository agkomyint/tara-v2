//! Limits of the queue, and call codes. Who fits whom is in `matching`.

/// A waiting person who has not checked in for this long has left.
pub const HEARTBEAT_SECONDS: i64 = 30;
/// Time to say "I'm in" once a match is found.
pub const READY_SECONDS: i64 = 30;
pub const MAX_TOPIC: usize = 200;
pub const MAX_LANGUAGES: usize = 6;

const ROOM_ALPHABET: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";
/// A call's code, such as `kxm-4p7-qr2`: easy to read out, hard to guess.
pub fn room_code(random: &[u8; 9]) -> String {
    let mut code = String::with_capacity(11);
    for (index, byte) in random.iter().enumerate() {
        if index == 3 || index == 6 {
            code.push('-');
        }
        code.push(char::from(ROOM_ALPHABET[usize::from(*byte) % ROOM_ALPHABET.len()]));
    }
    code
}

pub fn is_room_code(code: &str) -> bool {
    code.len() == 11
        && code.bytes().enumerate().all(|(index, byte)| {
            if index == 3 || index == 7 {
                byte == b'-'
            } else {
                ROOM_ALPHABET.contains(&byte)
            }
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_recognised() {
        let code = room_code(&[0, 1, 2, 30, 31, 200, 7, 8, 9]);
        assert!(is_room_code(&code), "{code}");
        for wrong in ["", "abc-def-gh", "abc-def-ghl", "abcdefghjkm", "abc-def-gh1", "ab/-def-ghj"] {
            assert!(!is_room_code(wrong), "{wrong}");
        }
    }
}
