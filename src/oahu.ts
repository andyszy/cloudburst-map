// Streets can omit craters altogether. Keep the anchors independent of its label tiles.
export const craters: [string, number, number][] = [
  ["Lēʻahi (Diamond Head)", -157.8058, 21.2619],
  ["Pūowaina (Punchbowl)", -157.8461, 21.3125],
  ["Kohelepelepe (Koko Crater)", -157.6884, 21.2858],
];

const olympus = "ʻAwaʻawaloa (Mount Olympus)";
const names = new Map([
  ["diamond head", craters[0][0]],
  ["diamond head crater", craters[0][0]],
  ["leahi", craters[0][0]],
  ["punchbowl", craters[1][0]],
  ["punchbowl crater", craters[1][0]],
  ["puowaina", craters[1][0]],
  ["koko crater", craters[2][0]],
  ["kohelepelepe", craters[2][0]],
  ["rocky hill", "Puʻu o Mānoa (Rocky Hill)"],
  ["mount olympus", olympus],
  ["mt olympus", olympus],
  ["mt. olympus", olympus],
  ["awaawaloa", olympus],
  ["mount tantalus", "Puʻu ʻŌhiʻa (Tantalus)"],
  ["tantalus", "Puʻu ʻŌhiʻa (Tantalus)"],
  ["round top", "Puʻu ʻUalakaʻa (Round Top)"],
  ["manoa", "Mānoa"],
  ["waahila", "Waʻahila"],
  ["hawaii", "Hawaiʻi"],
  ["waikiki", "Waikīkī"],
  ["kahala", "Kāhala"],
  ["kaimuki", "Kaimukī"],
  ["kakaako", "Kakaʻako"],
  ["pawaa", "Pāwaʻa"],
  ["nuuanu", "Nuʻuanu"],
  ["palolo", "Pālolo"],
  ["hawaii kai", "Hawaiʻi Kai"],
  ["kaneohe", "Kāneʻohe"],
  ["waianae", "Waiʻanae"],
  ["waimanalo", "Waimānalo"],
  ["haleiwa", "Haleʻiwa"],
  ["laie", "Lāʻie"],
  ["oahu", "Oʻahu"],
]);

export function placeName(name: string, lng: number, lat: number) {
  if (lng < -158.3 || lng > -157.6 || lat < 21.2 || lat > 21.75) return name;
  const key = name.normalize("NFD").replace(/[\u0304ʻ‘’']/g, "").toLowerCase();
  return names.get(key) ?? name;
}
