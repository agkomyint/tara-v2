//! Fitting tasks into the free time of a day. Plain arithmetic on seconds, so it is tested without a database.

/// Free time left between two things.
const GAP: i64 = 5 * 60;
/// Blocks start on a five-minute mark.
const MARK: i64 = 5 * 60;

#[derive(Debug, PartialEq)]
pub struct Block {
    /// Where the task is in the list given.
    pub task: usize,
    pub start: i64,
    pub end: i64,
}

fn mark(at: i64) -> i64 {
    (at + MARK - 1).div_euclid(MARK) * MARK
}

/// What is free between `from` and `to`, keeping the gap around everything busy.
fn free(busy: &[(i64, i64)], from: i64, to: i64) -> Vec<(i64, i64)> {
    let mut taken: Vec<(i64, i64)> = busy.iter().map(|(start, end)| (start - GAP, end + GAP)).collect();
    taken.sort_unstable();
    let (mut at, mut slots) = (from, Vec::new());
    for (start, end) in taken {
        if start > at && at < to {
            slots.push((at, start.min(to)));
        }
        at = at.max(end);
    }
    if at < to {
        slots.push((at, to));
    }
    slots
}

/// Each task, in the order given, takes the earliest free time that holds all of it, never in the past. Answers
/// the blocks, soonest first, and the places of the tasks that did not fit.
pub fn fit(minutes: &[i64], busy: &[(i64, i64)], from: i64, to: i64, now: i64) -> (Vec<Block>, Vec<usize>) {
    let mut slots = free(busy, from.max(mark(now)), to);
    for slot in &mut slots {
        slot.0 = mark(slot.0);
    }
    let (mut blocks, mut left) = (Vec::new(), Vec::new());
    for (task, minutes) in minutes.iter().enumerate() {
        let need = minutes * 60;
        match slots.iter_mut().find(|slot| slot.1 - slot.0 >= need) {
            Some(slot) => {
                blocks.push(Block {
                    task,
                    start: slot.0,
                    end: slot.0 + need,
                });
                slot.0 = mark(slot.0 + need + GAP);
            }
            None => left.push(task),
        }
    }
    blocks.sort_by_key(|block| block.start);
    (blocks, left)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: i64 = 3600;
    const M: i64 = 60;

    fn block(task: usize, start: i64, end: i64) -> Block {
        Block { task, start, end }
    }

    #[test]
    fn tasks_fill_the_free_time_with_gaps() {
        // A meeting from 10 to 11 in a day from 9 to 12.
        let (blocks, left) = fit(&[30, 60, 15], &[(10 * HOUR, 11 * HOUR)], 9 * HOUR, 12 * HOUR, 0);
        assert_eq!(
            blocks,
            [
                block(0, 9 * HOUR, 9 * HOUR + 30 * M),
                // The hour does not fit before the meeting, so the quarter after it does.
                block(2, 9 * HOUR + 35 * M, 9 * HOUR + 50 * M),
            ]
        );
        // After the meeting and its gap only 55 minutes remain.
        assert_eq!(left, [1]);
        let (blocks, left) = fit(&[55], &[(10 * HOUR, 11 * HOUR)], 9 * HOUR + 30 * M, 12 * HOUR, 0);
        assert_eq!((blocks, left), (vec![block(0, 11 * HOUR + 5 * M, 12 * HOUR)], vec![]));
    }

    #[test]
    fn nothing_is_planned_in_the_past() {
        let (blocks, _) = fit(&[30], &[], 9 * HOUR, 18 * HOUR, 13 * HOUR + 2 * M);
        assert_eq!(blocks, [block(0, 13 * HOUR + 5 * M, 13 * HOUR + 35 * M)]);
        let (blocks, left) = fit(&[30], &[], 9 * HOUR, 18 * HOUR, 20 * HOUR);
        assert_eq!((blocks, left), (vec![], vec![0]));
    }
}
