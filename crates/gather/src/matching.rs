//! Who should meet, with no database: how well two people fit, the live queue's bar, free times and the daily
//! round's groups. The same rules as the first Taraspace.
use std::collections::{BTreeSet, HashMap, HashSet};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const MAX_GROUP: usize = 4;
pub const MEETING_MINUTES: i64 = 30;
/// People met or offered within this many days are not matched again.
pub const REMATCH_DAYS: i32 = 60;

const STOP: [&str; 25] = [
    "and", "the", "for", "with", "that", "this", "from", "into", "your", "you", "our", "who", "want", "need", "help", "looking", "people", "some", "more",
    "like", "can", "will", "about", "have", "make",
];
const STOP_TOO: [&str; 3] = ["work", "working", "new"];

/// Between words. Letters, digits and the marks written on them (Burmese vowel signs included) are not.
fn is_break(c: char) -> bool {
    if c.is_alphanumeric() {
        return false;
    }
    c.is_ascii()
        || c.is_whitespace()
        || matches!(c, '\u{a0}'..='\u{bf}' | '\u{2000}'..='\u{2bff}' | '\u{3000}'..='\u{303f}' | '\u{ff00}'..='\u{ff0f}' | '\u{104a}'..='\u{104f}' | '\u{1f000}'..)
}

/// Lower-case words of three characters or more, minus filler.
pub fn terms(text: &str) -> BTreeSet<String> {
    text.to_lowercase()
        .split(is_break)
        .filter(|word| word.chars().count() >= 3 && !STOP.contains(word) && !STOP_TOO.contains(word))
        .map(str::to_string)
        .collect()
}

/// What matching knows about a person's words.
#[derive(Clone, Debug, Default)]
pub struct About {
    pub working_on: String,
    pub can_help: String,
    pub looking_for: String,
    /// Short English tags.
    pub offers: Vec<String>,
    pub needs: Vec<String>,
    pub topics: Vec<String>,
    pub industry: Option<String>,
}

fn tags(values: &[String]) -> BTreeSet<String> {
    values
        .iter()
        .map(|value| value.trim().to_lowercase())
        .filter(|value| !value.is_empty())
        .collect()
}

fn both(a: &BTreeSet<String>, b: &BTreeSet<String>) -> Vec<String> {
    a.intersection(b).cloned().collect()
}

fn unique(groups: &[&[String]]) -> Vec<String> {
    let mut seen = HashSet::new();
    groups
        .iter()
        .flat_map(|group| group.iter())
        .filter(|word| seen.insert(word.as_str()))
        .take(6)
        .cloned()
        .collect()
}

/// How well two people fit, and why. What one looks for and the other can help with counts most, both ways; working
/// on the same thing counts a little. Zero means no reason to meet.
pub fn fit(a: &About, b: &About) -> (usize, Vec<String>) {
    let a_needs = both(&terms(&a.looking_for), &terms(&b.can_help));
    let b_needs = both(&terms(&b.looking_for), &terms(&a.can_help));
    let same_work = both(&terms(&a.working_on), &terms(&b.working_on));
    // Tags catch what the words miss: other languages, synonyms.
    let a_tag_needs = both(&tags(&a.needs), &tags(&b.offers));
    let b_tag_needs = both(&tags(&b.needs), &tags(&a.offers));
    let topics = both(&tags(&a.topics), &tags(&b.topics));
    let industry: Vec<String> = match (&a.industry, &b.industry) {
        (Some(mine), Some(theirs)) if !mine.is_empty() && mine.to_lowercase() == theirs.to_lowercase() => vec![mine.to_lowercase()],
        _ => Vec::new(),
    };
    let score = 2 * a_needs.len() + 2 * b_needs.len() + same_work.len() + 3 * a_tag_needs.len() + 3 * b_tag_needs.len() + topics.len() + industry.len();
    (score, unique(&[&a_tag_needs, &b_tag_needs, &a_needs, &b_needs, &topics, &industry, &same_work]))
}

/// The fit a live match needs, by how long the longer waiter has waited: picky at first, then wider, and after a few
/// minutes anyone sharing a language. Language is never relaxed.
pub fn min_score(waited_seconds: i64) -> usize {
    match waited_seconds {
        ..60 => 3,
        60..180 => 1,
        _ => 0,
    }
}

/// Seconds until the bar next drops, or `None` once it is at its lowest.
pub fn next_bar_drop(waited_seconds: i64) -> Option<i64> {
    [60, 180].into_iter().find(|edge| waited_seconds < *edge).map(|edge| edge - waited_seconds)
}

/// Fit, plus a bonus when what they want to talk about right now overlaps.
pub fn live_fit(a: &About, a_topic: &str, b: &About, b_topic: &str) -> (usize, Vec<String>) {
    let (score, shared) = fit(a, b);
    let words =
        |about: &About, topic: &str| -> BTreeSet<String> { terms(topic).into_iter().chain(terms(&about.working_on)).chain(terms(&about.can_help)).collect() };
    let topical: Vec<String> = both(&terms(a_topic), &words(b, b_topic))
        .into_iter()
        .chain(both(&terms(b_topic), &words(a, a_topic)))
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    (score + 2 * topical.len(), unique(&[&topical, &shared]))
}

/// Why a pair did or did not match. `Avoided` is met or offered lately, or blocked, and is never relaxed.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Verdict {
    Match,
    BelowBar,
    NoLanguage,
    Avoided,
}

pub fn verdict(avoided: bool, shared_language: bool, score: usize, bar: usize) -> Verdict {
    if avoided {
        Verdict::Avoided
    } else if !shared_language {
        Verdict::NoLanguage
    } else if score < bar {
        Verdict::BelowBar
    } else {
        Verdict::Match
    }
}

/// The first of the first person's languages that everyone has.
pub fn shared_language<'a>(people: &[&'a [String]]) -> Option<&'a String> {
    let (first, rest) = people.split_first()?;
    first.iter().find(|language| {
        rest.iter()
            .all(|theirs| theirs.iter().any(|other| other.to_lowercase() == language.to_lowercase()))
    })
}

/// One line on why, with no model call.
pub fn live_reason(shared: &[String], language: &str) -> String {
    let about: Vec<&str> = shared.iter().take(3).map(String::as_str).collect();
    match about.split_last() {
        None => format!("You were both up for meeting someone new right now. Say hi in {language}."),
        Some((last, [])) => format!("You both care about {last}. Say hi in {language}."),
        Some((last, rest)) => format!("You both care about {} and {last}. Say hi in {language}.", rest.join(", ")),
    }
}

/// A weekly window in the person's own time zone. Day 0 is Sunday; times are `HH:MM`.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Slot {
    pub day: u32,
    pub start: String,
    pub end: String,
}

/// Minutes since midnight of `HH:MM`, up to `24:00`.
pub fn clock(text: &str) -> Option<i64> {
    let (hours, minutes) = text.split_once(':')?;
    if hours.len() != 2 || minutes.len() != 2 || !text.chars().all(|c| c.is_ascii_digit() || c == ':') {
        return None;
    }
    let (hours, minutes): (i64, i64) = (hours.parse().ok()?, minutes.parse().ok()?);
    (minutes < 60 && (hours < 24 || (hours == 24 && minutes == 0))).then_some(hours * 60 + minutes)
}

/// A half-hour start as one time zone sees it.
#[derive(Clone, Copy, Debug)]
pub struct Local {
    /// Seconds since 1970.
    pub at: i64,
    pub day: u32,
    pub minute: i64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Group {
    Pair,
    Group,
    Any,
}

impl Group {
    pub fn parse(text: &str) -> Group {
        match text {
            "pair" => Group::Pair,
            "group" => Group::Group,
            _ => Group::Any,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Candidate {
    pub id: Uuid,
    pub about: About,
    pub languages: Vec<String>,
    pub timezone: String,
    pub availability: Vec<Slot>,
    pub group: Group,
    /// Meetings left this week after the ones already booked.
    pub room: i64,
    /// Blocks either way, plus anyone met or offered lately.
    pub avoid: HashSet<Uuid>,
}

#[derive(Debug, PartialEq)]
pub struct Planned {
    pub people: Vec<Uuid>,
    /// Seconds since 1970.
    pub starts_at: i64,
    pub shared: Vec<String>,
    pub language: String,
}

/// The earliest start when everyone is free for the whole meeting. `times` holds, for each time zone, the same starts
/// in the same order.
fn find_slot(people: &[&Candidate], times: &HashMap<String, Vec<Local>>) -> Option<i64> {
    let lists: Vec<(&Candidate, &Vec<Local>)> = people
        .iter()
        .map(|person| Some((*person, times.get(&person.timezone)?)))
        .collect::<Option<_>>()?;
    let count = lists.iter().map(|(_, list)| list.len()).min()?;
    (0..count)
        .find(|index| {
            lists.iter().all(|(person, list)| {
                let start = list[*index];
                person.availability.iter().any(|slot| {
                    slot.day == start.day
                        && clock(&slot.start).is_some_and(|from| from <= start.minute)
                        && clock(&slot.end).is_some_and(|to| start.minute + MEETING_MINUTES <= to)
                })
            })
        })
        .map(|index| lists[0].1[index].at)
}

fn can_meet(a: &Candidate, b: &Candidate) -> bool {
    a.id != b.id && !a.avoid.contains(&b.id) && !b.avoid.contains(&a.id)
}

fn language_of(people: &[&Candidate]) -> Option<String> {
    shared_language(&people.iter().map(|person| person.languages.as_slice()).collect::<Vec<_>>()).cloned()
}

/// This round's meetings. Pairs form best fit first; a pair grows into a group when everyone in it accepts groups,
/// fits someone in it, shares a language and has a common free time. One meeting each at most.
pub fn propose(people: &[Candidate], times: &HashMap<String, Vec<Local>>) -> Vec<Planned> {
    let open: Vec<&Candidate> = people
        .iter()
        .filter(|person| person.room > 0 && !person.availability.is_empty() && !person.languages.is_empty())
        .collect();
    let mut pairs = Vec::new();
    for (index, a) in open.iter().enumerate() {
        for b in &open[index + 1..] {
            if !can_meet(a, b) || language_of(&[a, b]).is_none() {
                continue;
            }
            let (score, shared) = fit(&a.about, &b.about);
            if score > 0 {
                pairs.push((score, *a, *b, shared));
            }
        }
    }
    pairs.sort_by(|x, y| y.0.cmp(&x.0).then(x.1.id.cmp(&y.1.id)).then(x.2.id.cmp(&y.2.id)));

    let mut taken: HashSet<Uuid> = HashSet::new();
    let mut meetings = Vec::new();
    for (_, a, b, shared) in pairs {
        if taken.contains(&a.id) || taken.contains(&b.id) {
            continue;
        }
        let mut group = vec![a, b];
        let mut words = shared;
        let Some(mut starts_at) = find_slot(&group, times) else { continue };
        if group.iter().all(|person| person.group != Group::Pair) {
            for extra in &open {
                if group.len() >= MAX_GROUP {
                    break;
                }
                if taken.contains(&extra.id) || extra.group == Group::Pair || !group.iter().all(|member| can_meet(member, extra)) {
                    continue;
                }
                let best = group
                    .iter()
                    .map(|member| fit(&member.about, &extra.about))
                    .max_by_key(|(score, _)| *score)
                    .unwrap_or_default();
                let mut next = group.clone();
                next.push(extra);
                if best.0 == 0 || language_of(&next).is_none() {
                    continue;
                }
                let Some(slot) = find_slot(&next, times) else { continue };
                group = next;
                starts_at = slot;
                words = unique(&[&words, &best.1]);
            }
        }
        // Someone who only wants groups does not get a one-to-one.
        if group.len() == 2 && group.iter().any(|person| person.group == Group::Group) {
            continue;
        }
        taken.extend(group.iter().map(|person| person.id));
        meetings.push(Planned {
            people: group.iter().map(|person| person.id).collect(),
            starts_at,
            shared: words,
            language: language_of(&group).unwrap_or_default(),
        });
    }
    meetings
}

/// A meeting's state from everyone's answers: confirmed once nobody is pending and at least two said yes.
pub fn settle<'a>(responses: impl IntoIterator<Item = &'a str>) -> &'static str {
    let (mut pending, mut accepted) = (0, 0);
    for response in responses {
        match response {
            "pending" => pending += 1,
            "accepted" => accepted += 1,
            _ => {}
        }
    }
    if pending > 0 {
        "proposed"
    } else if accepted >= 2 {
        "confirmed"
    } else {
        "cancelled"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn about(working_on: &str, can_help: &str, looking_for: &str) -> About {
        About {
            working_on: working_on.into(),
            can_help: can_help.into(),
            looking_for: looking_for.into(),
            ..About::default()
        }
    }

    fn person(number: u128, about: About) -> Candidate {
        Candidate {
            id: Uuid::from_u128(number),
            about,
            languages: vec!["english".into()],
            timezone: "UTC".into(),
            availability: vec![Slot {
                day: 1,
                start: "09:00".into(),
                end: "10:00".into(),
            }],
            group: Group::Any,
            room: 1,
            avoid: HashSet::new(),
        }
    }

    fn times() -> HashMap<String, Vec<Local>> {
        let starts = [(100, 1, 8 * 60 + 30), (200, 1, 9 * 60), (300, 1, 9 * 60 + 30)];
        HashMap::from([("UTC".into(), starts.map(|(at, day, minute)| Local { at, day, minute }).to_vec())])
    }

    #[test]
    fn words_keep_their_marks_and_lose_filler() {
        assert_eq!(terms("Help with Rust, the games!"), BTreeSet::from(["rust".into(), "games".into()]));
        let burmese = "\u{1019}\u{103c}\u{1014}\u{103a}\u{1019}\u{102c}";
        assert!(terms(&format!("{burmese}\u{104b} ok")).contains(burmese));
    }

    #[test]
    fn what_one_needs_and_the_other_gives_counts_most() {
        let maker = about("games", "rust", "pixel art");
        let artist = about("comics", "pixel art", "rust");
        let (score, shared) = fit(&maker, &artist);
        assert_eq!(score, 2 * 2 + 2);
        assert!(shared.contains(&"rust".into()) && shared.contains(&"pixel".into()));
        assert_eq!(fit(&maker, &about("bread", "baking", "flour")).0, 0);
        let tagged = |needs: &[&str], offers: &[&str]| About {
            needs: needs.iter().map(|t| t.to_string()).collect(),
            offers: offers.iter().map(|t| t.to_string()).collect(),
            ..About::default()
        };
        assert_eq!(fit(&tagged(&["design"], &[]), &tagged(&[], &["Design"])).0, 3);
    }

    #[test]
    fn the_bar_drops_and_the_topic_helps() {
        assert_eq!((min_score(0), min_score(59), min_score(60), min_score(180)), (3, 3, 1, 0));
        assert_eq!((next_bar_drop(10), next_bar_drop(100), next_bar_drop(200)), (Some(50), Some(80), None));
        let none = About::default();
        assert_eq!(live_fit(&none, "rust games", &none, "games").0, 2);
        assert_eq!(live_fit(&none, "rust games", &none, "rust games").0, 4);
        assert_eq!(verdict(true, true, 9, 0), Verdict::Avoided);
        assert_eq!(verdict(false, false, 9, 0), Verdict::NoLanguage);
        assert_eq!(verdict(false, true, 2, 3), Verdict::BelowBar);
        assert!(live_reason(&["a".into(), "b".into(), "c".into()], "thai").contains("a, b and c"));
    }

    #[test]
    fn a_round_pairs_the_best_fit_at_a_common_time() {
        let people = [
            person(1, about("", "rust", "design")),
            person(2, about("", "design", "rust")),
            person(3, about("", "cooking", "farming")),
        ];
        let made = propose(&people, &times());
        assert_eq!(made.len(), 1);
        assert_eq!((made[0].people.len(), made[0].starts_at, made[0].language.as_str()), (2, 200, "english"));

        let mut apart = people.clone();
        apart[0].avoid.insert(apart[1].id);
        assert!(propose(&apart, &times()).is_empty());
        let mut busy = people.clone();
        busy[1].room = 0;
        assert!(propose(&busy, &times()).is_empty());
        let mut groups_only = people.clone();
        groups_only[0].group = Group::Group;
        assert!(propose(&groups_only, &times()).is_empty());
    }

    #[test]
    fn a_pair_grows_into_a_group_that_everyone_wants() {
        let mut people = vec![
            person(1, about("", "rust", "design")),
            person(2, about("", "design", "rust")),
            person(3, about("", "writing", "design")),
        ];
        assert_eq!(propose(&people, &times())[0].people.len(), 3);
        people[0].group = Group::Pair;
        assert_eq!(propose(&people, &times())[0].people.len(), 2);
    }

    #[test]
    fn answers_settle_a_meeting() {
        assert_eq!(settle(["accepted", "pending"]), "proposed");
        assert_eq!(settle(["accepted", "accepted", "declined"]), "confirmed");
        assert_eq!(settle(["accepted", "declined"]), "cancelled");
        assert_eq!(
            (clock("09:30"), clock("24:00"), clock("24:30"), clock("9:30")),
            (Some(570), Some(1440), None, None)
        );
    }
}
