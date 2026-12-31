"use strict";

// Maths and reasoning questions made from templates. The answers are calculated, so they are
// right by construction. Fixed numbers, no randomness: the same questions come out every time.
//
// make(i) gives { q, right, wrong: [a, b, c], why } for i = 0, 1, 2 …

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const lcm = (a, b) => (a * b) / gcd(a, b);
const rs = (n) => `₹${Number(n).toLocaleString("en-IN")}`;
const frac = (n, d) => { const g = gcd(n, d); return d / g === 1 ? `${n / g}` : `${n / g}/${d / g}`; };
const pick = (list, i) => list[i % list.length];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const JUNIOR = [5, 8];
const SENIOR = [9, 12];

const TOPICS = [
  // ── Classes 5 to 8 ──────────────────────────────────────────────────────────
  { subject: "Maths", topic: "LCM and HCF", grades: JUNIOR, make: (i) => {
    const [a, b] = pick([[12, 18], [8, 12], [15, 20], [9, 12], [14, 21], [16, 24], [10, 15], [18, 24], [20, 30], [21, 28], [24, 36], [25, 40]], i);
    const h = gcd(a, b), l = lcm(a, b);
    return i % 2
      ? { q: `What is the HCF of ${a} and ${b}?`, right: h, wrong: [l, h * 2, 1], why: `${h} is the largest number that divides both: ${a} = ${h} × ${a / h} and ${b} = ${h} × ${b / h}.` }
      : { q: `What is the LCM of ${a} and ${b}?`, right: l, wrong: [a * b === l ? l * 2 : a * b, h, l + a], why: `HCF is ${h}, and LCM = ${a} × ${b} ÷ ${h} = ${l}. It is the smallest number both divide.` };
  }, lesson: { idea: "LCM is the smallest number that two numbers both divide. HCF is the largest number that divides them both.",
    points: ["Break each number into prime factors.", "HCF: take the primes they share, with the smaller power.", "LCM: take every prime, with the larger power.", "Check: LCM × HCF = the product of the two numbers."],
    example: "12 = 2² × 3 and 18 = 2 × 3². HCF = 2 × 3 = 6. LCM = 2² × 3² = 36. Check: 6 × 36 = 216 = 12 × 18." } },

  { subject: "Maths", topic: "Fractions", grades: JUNIOR, make: (i) => {
    const [a, b, c, d] = pick([[1, 2, 1, 3], [2, 5, 1, 4], [3, 4, 1, 6], [2, 3, 1, 5], [5, 6, 1, 4], [3, 8, 1, 2], [4, 5, 1, 2], [7, 10, 1, 4], [5, 8, 1, 3], [2, 7, 1, 2]], i);
    const minus = i % 2 && a * d > c * b, m = lcm(b, d), p = (a * m) / b, q = (c * m) / d, r = minus ? p - q : p + q;
    const n = minus ? a * d - c * b : a * d + c * b;
    return { q: `Work out ${a}/${b} ${minus ? "−" : "+"} ${c}/${d}`, right: frac(n, b * d),
      wrong: [frac(minus ? Math.abs(a - c) || 1 : a + c, b + d), frac(n + 1, b * d), frac(minus ? a * d + c * b : Math.abs(a * d - c * b) || 1, b * d)],
      why: `With the common denominator ${m}: ${p}/${m} ${minus ? "−" : "+"} ${q}/${m} = ${r}/${m}${gcd(r, m) > 1 ? ` = ${frac(r, m)}` : ""}.` };
  }, lesson: { idea: "Fractions can be added or subtracted only when their denominators (bottom numbers) are the same.",
    points: ["Find a common denominator.", "Change both fractions to it.", "Add or subtract only the numerators (top numbers).", "Simplify the answer."],
    example: "1/2 + 1/3: the common denominator is 6. 3/6 + 2/6 = 5/6. Adding the bottoms (1/2 + 1/3 = 2/5) is the usual mistake." } },

  { subject: "Maths", topic: "Percentages", grades: JUNIOR, make: (i) => {
    const [p, n] = pick([[10, 250], [25, 80], [20, 450], [15, 200], [40, 90], [5, 640], [75, 120], [30, 70], [12, 300], [60, 150], [35, 400], [45, 80]], i);
    const v = (p * n) / 100;
    return i % 3 === 2
      ? { q: `A student got ${v} marks out of ${n}. What percentage is that?`, right: `${p}%`, wrong: [`${p + 5}%`, `${100 - p === p ? p + 10 : 100 - p}%`, `${p + 15}%`], why: `${v} ÷ ${n} × 100 = ${p}%.` }
      : { q: `What is ${p}% of ${n}?`, right: v, wrong: [v + 10, v * 2, n - v === v ? v + 5 : n - v], why: `${p}% means ${p} out of 100, so ${p}/100 × ${n} = ${v}.` };
  }, lesson: { idea: "Per cent means “out of 100”. 25% is 25/100, or a quarter.",
    points: ["To find p% of a number, multiply it by p/100.", "To write marks as a percentage, divide by the total and multiply by 100.", "10% is easy: move the decimal point one place. Build other percentages from it."],
    example: "15% of 200: 10% is 20 and 5% is half of that, 10. Together 30." } },

  { subject: "Maths", topic: "Simple equations", grades: JUNIOR, make: (i) => {
    const [a, x, b] = pick([[3, 5, 4], [2, 9, 7], [5, 4, 3], [4, 7, 5], [6, 3, 8], [7, 6, 2], [3, 12, 9], [8, 5, 6], [2, 15, 11], [9, 4, 1]], i);
    const minus = i % 2, c = minus ? a * x - b : a * x + b;
    return { q: `Solve ${a}x ${minus ? "−" : "+"} ${b} = ${c}`, right: `x = ${x}`, wrong: [`x = ${x + 1}`, `x = ${x + 3}`, `x = ${a * x}`],
      why: `${minus ? "Add" : "Subtract"} ${b} on both sides: ${a}x = ${a * x}. Divide by ${a}: x = ${x}.` };
  }, lesson: { idea: "An equation is a balance. Whatever you do to one side, do to the other.",
    points: ["First move the plain number away by doing the opposite.", "Then divide by the number in front of x.", "Put your answer back in to check it."],
    example: "3x + 4 = 19. Subtract 4: 3x = 15. Divide by 3: x = 5. Check: 3 × 5 + 4 = 19." } },

  { subject: "Maths", topic: "Area and perimeter", grades: JUNIOR, make: (i) => {
    const [l, w] = pick([[8, 5], [12, 7], [15, 4], [9, 6], [20, 11], [14, 10], [25, 8], [18, 5], [13, 9], [30, 12]], i);
    return i % 2
      ? { q: `A rectangular garden is ${l} m long and ${w} m wide. How much fence goes around it?`, right: `${2 * (l + w)} m`, wrong: [`${l * w} m`, `${l + w} m`, `${2 * (l + w) + 4} m`], why: `Fence goes along all sides, so it is the perimeter: 2 × (${l} + ${w}) = ${2 * (l + w)} m.` }
      : { q: `What is the area of a rectangle ${l} cm long and ${w} cm wide?`, right: `${l * w} cm²`, wrong: [`${2 * (l + w)} cm²`, `${l + w} cm²`, `${l * w + l} cm²`], why: `Area = length × width = ${l} × ${w} = ${l * w} cm².` };
  }, lesson: { idea: "Perimeter is the distance around a shape. Area is the space inside it.",
    points: ["Rectangle perimeter = 2 × (length + width).", "Rectangle area = length × width.", "Perimeter is in cm or m. Area is in cm² or m².", "Fences and borders need the perimeter. Tiles and paint need the area."],
    example: "A room 8 m by 5 m: perimeter = 2 × 13 = 26 m, area = 40 m²." } },

  { subject: "Maths", topic: "Averages", grades: JUNIOR, make: (i) => {
    const base = pick([12, 20, 35, 48, 15, 60, 27, 72, 33, 50], i), s = pick([2, 4, 5, 3, 6], i);
    const nums = [base - 2 * s, base - s, base, base + s, base + 2 * s].map((n, k) => (k === 0 ? n + s : k === 4 ? n - s : n));
    return { q: `What is the average of ${nums.join(", ")}?`, right: base, wrong: [base + 1, nums.reduce((a, b) => a + b), base - s], why: `The sum is ${nums.reduce((a, b) => a + b)}. Divide by 5 numbers: ${base}.` };
  }, lesson: { idea: "The average (mean) is what each would get if everything were shared equally.",
    points: ["Add all the numbers.", "Divide by how many there are.", "The average always lies between the smallest and the largest number."],
    example: "Marks 40, 50 and 60: the sum is 150, and 150 ÷ 3 = 50." } },

  { subject: "Maths", topic: "Ratio", grades: JUNIOR, make: (i) => {
    const [a, b, k] = pick([[2, 3, 10], [1, 4, 20], [3, 5, 15], [4, 1, 30], [5, 7, 10], [2, 7, 20], [3, 4, 25], [5, 3, 50], [1, 2, 45], [4, 5, 12]], i), t = (a + b) * k;
    return { q: `${rs(t)} is shared between Asha and Ravi in the ratio ${a} : ${b}. How much does Asha get?`, right: rs(a * k), wrong: [rs(b * k), rs(Math.round(t / 2)), rs(a * k + k), rs(a * k - k / 5), rs(a * k + k / 5)],
      why: `There are ${a} + ${b} = ${a + b} parts, and one part is ${rs(k)}. Asha gets ${a} × ${rs(k)} = ${rs(a * k)}.` };
  }, lesson: { idea: "A ratio says how many equal parts each side gets.",
    points: ["Add the parts.", "Divide the total by that to find one part.", "Multiply by each person's number of parts."],
    example: "Share ₹50 in the ratio 2 : 3. There are 5 parts, each ₹10. The shares are ₹20 and ₹30." } },

  { subject: "Maths", topic: "Integers", grades: JUNIOR, make: (i) => {
    const [a, b] = pick([[-7, 12], [-15, 6], [8, -13], [-9, -4], [5, -11], [-20, 14], [-6, -8], [17, -9], [-3, 10], [-12, -5]], i);
    const f = (n) => (n < 0 ? `(−${-n})` : `${n}`), sh = (n) => (n < 0 ? `−${-n}` : `${n}`), op = i % 3, v = op === 0 ? a + b : op === 1 ? a - b : a * b;
    const w = [...new Set([-v, v + 2, op === 2 ? a + b : a * b, v - 3, v + 5])].filter((n) => n !== v).slice(0, 3);
    return { q: `Work out ${f(a)} ${["+", "−", "×"][op]} ${f(b)}`, right: sh(v), wrong: w.map(sh),
      why: op === 1 ? `Subtracting is adding the opposite: ${f(a)} + ${f(-b)} = ${sh(v)}.` : op === 2 ? `${Math.abs(a)} × ${Math.abs(b)} = ${Math.abs(v)}. ${a * b > 0 ? "Same signs give plus." : "Different signs give minus."}` : `Start at ${sh(a)} on the number line and move ${Math.abs(b)} to the ${b > 0 ? "right" : "left"}: ${sh(v)}.` };
  }, lesson: { idea: "Integers are whole numbers with their negatives: … −2, −1, 0, 1, 2 …",
    points: ["Adding a positive number moves right on the number line, adding a negative one moves left.", "Subtracting a number is the same as adding its opposite: 5 − (−3) = 5 + 3.", "Multiplying: same signs give plus, different signs give minus."],
    example: "(−7) + 12: start at −7 and move 12 to the right. You reach 5." } },

  { subject: "Maths", topic: "Angles in a triangle", grades: JUNIOR, make: (i) => {
    const [a, b] = pick([[50, 60], [90, 35], [45, 45], [70, 80], [120, 25], [30, 75], [65, 55], [100, 40], [38, 72], [85, 47]], i), c = 180 - a - b;
    return { q: `Two angles of a triangle are ${a}° and ${b}°. What is the third angle?`, right: `${c}°`, wrong: [`${c + 10}°`, `${a + b}°`, `${360 - a - b}°`, `${c - 5}°`], why: `The three angles add up to 180°: 180 − ${a} − ${b} = ${c}°.` };
  }, lesson: { idea: "The three angles of every triangle add up to 180°.",
    points: ["Add the two angles you know and subtract from 180°.", "Equilateral triangle: all three are 60°.", "Isosceles triangle: the two angles opposite the equal sides are equal.", "A triangle can have only one right or obtuse angle."],
    example: "Angles 50° and 60°: the third is 180 − 110 = 70°." } },

  // ── Classes 9 to 12 ─────────────────────────────────────────────────────────
  { subject: "Maths", topic: "Quadratic equations", grades: SENIOR, make: (i) => {
    const [p, q] = pick([[2, 3], [1, 5], [4, 6], [-2, 5], [3, 7], [-1, 4], [2, 8], [-3, 6], [5, 6], [-4, 2]], i), s = p + q, m = p * q;
    const t = (n) => (n < 0 ? `−${-n}` : n), mid = s === 0 ? "" : s > 0 ? ` − ${s === 1 ? "" : s}x` : ` + ${-s === 1 ? "" : -s}x`;
    return { q: `What are the roots of x²${mid} ${m < 0 ? `− ${-m}` : `+ ${m}`} = 0?`, right: `${t(p)} and ${t(q)}`, wrong: [`${t(-p)} and ${t(-q)}`, `${t(p + 1)} and ${t(q + 1)}`, `${t(p)} and ${t(-q)}`],
      why: `The roots add up to ${t(s)} and multiply to ${t(m)}. ${t(p)} and ${t(q)} do both.` };
  }, lesson: { idea: "A quadratic equation has the form ax² + bx + c = 0 (a is not 0) and at most two roots.",
    points: ["Sum of the roots = −b/a, product = c/a.", "Factorise: find two numbers with that sum and product.", "Otherwise use x = (−b ± √(b² − 4ac)) / 2a.", "b² − 4ac tells the kind. Positive: two different real roots. Zero: two equal real roots. Negative: no real roots."],
    example: "x² − 5x + 6 = 0: 2 and 3 add up to 5 and multiply to 6, so (x − 2)(x − 3) = 0 and x = 2 or 3." } },

  { subject: "Maths", topic: "Arithmetic progressions", grades: SENIOR, make: (i) => {
    const [a, d, n] = pick([[3, 4, 10], [5, 3, 12], [2, 7, 8], [10, 5, 15], [1, 6, 20], [7, 2, 25], [4, 9, 6], [20, 3, 11], [6, 8, 9], [15, 4, 16]], i), v = a + (n - 1) * d, sum = (n * (a + v)) / 2;
    return i % 2
      ? { q: `What is the sum of the first ${n} terms of ${a}, ${a + d}, ${a + 2 * d}, …?`, right: sum, wrong: [sum + d, n * v, sum - a], why: `The last term is ${a} + ${n - 1} × ${d} = ${v}. Sum = ${n}/2 × (${a} + ${v}) = ${sum}.` }
      : { q: `What is term number ${n} of ${a}, ${a + d}, ${a + 2 * d}, …?`, right: v, wrong: [v + d, a + n * d + 1, v - d], why: `aₙ = a + (n − 1)d = ${a} + ${n - 1} × ${d} = ${v}.` };
  }, lesson: { idea: "In an arithmetic progression every term is the one before plus the same number d.",
    points: ["nth term: aₙ = a + (n − 1)d.", "Sum of n terms: Sₙ = n/2 × (first + last).", "The usual mistake is to use n instead of n − 1."],
    example: "3, 7, 11, …: a = 3, d = 4. The 10th term is 3 + 9 × 4 = 39." } },

  { subject: "Maths", topic: "Pythagoras theorem", grades: SENIOR, make: (i) => {
    const [a, b, c] = pick([[3, 4, 5], [6, 8, 10], [5, 12, 13], [9, 12, 15], [8, 15, 17], [12, 16, 20], [7, 24, 25], [15, 20, 25], [10, 24, 26], [20, 21, 29]], i);
    return i % 2
      ? { q: `A ladder ${c} m long leans on a wall. Its foot is ${a} m from the wall. How high does it reach?`, right: `${b} m`, wrong: [`${c - a} m`, `${b + 2} m`, `${c + a} m`].map((x) => (x === `${b} m` ? `${b + 3} m` : x)), why: `The ladder is the hypotenuse: height² = ${c}² − ${a}² = ${c * c - a * a}, so the height is ${b} m.` }
      : { q: `The two short sides of a right triangle are ${a} cm and ${b} cm. How long is the hypotenuse?`, right: `${c} cm`, wrong: [`${a + b} cm`, `${c + 1} cm`, `${c + 3} cm`], why: `${a}² + ${b}² = ${a * a} + ${b * b} = ${c * c}, and √${c * c} = ${c} cm.` };
  }, lesson: { idea: "In a right triangle, the square of the longest side equals the sum of the squares of the other two.",
    points: ["The longest side, the hypotenuse, is opposite the right angle.", "Finding the hypotenuse: add the squares.", "Finding a short side: subtract the squares.", "Worth knowing: 3-4-5, 5-12-13, 8-15-17."],
    example: "Sides 6 and 8: 36 + 64 = 100, so the hypotenuse is 10." } },

  { subject: "Maths", topic: "Probability", grades: SENIOR, make: (i) => {
    const [r, b, g] = pick([[3, 5, 2], [4, 6, 5], [2, 3, 7], [5, 5, 10], [6, 4, 2], [1, 4, 5], [7, 3, 4], [8, 2, 6], [3, 9, 6], [5, 2, 8]], i), t = r + b + g, not = i % 2, n = not ? b + g : r;
    const wrong = [...new Set([frac(not ? r : b + g, t), frac(g, t), frac(b, t), frac(n + 1, t), `1/${t}`])].filter((x) => x !== frac(n, t)).slice(0, 3);
    return { q: `A bag has ${r} red, ${b} blue and ${g} green balls. One is taken without looking. What is the probability that it is ${not ? "not " : ""}red?`, right: frac(n, t), wrong,
      why: `${n} of the ${t} balls ${n === 1 ? "is" : "are"} ${not ? "not " : ""}red: ${n}/${t}${gcd(n, t) > 1 ? ` = ${frac(n, t)}` : ""}.` };
  }, lesson: { idea: "Probability = the ways it can happen ÷ all the possible outcomes, when each is equally likely.",
    points: ["It is always between 0 (impossible) and 1 (certain).", "P(not A) = 1 − P(A).", "Count all outcomes first, then the ones you want."],
    example: "A fair die shows 1 to 6. An even number is 2, 4 or 6: 3/6 = 1/2." } },

  { subject: "Maths", topic: "Compound interest", grades: SENIOR, make: (i) => {
    const [p, r] = pick([[1000, 10], [2000, 5], [5000, 10], [4000, 5], [10000, 8], [8000, 10], [2500, 20], [10000, 12], [6000, 5], [20000, 10]], i), a = p * (1 + r / 100) ** 2, ci = Math.round((a - p) * 100) / 100, si = (2 * p * r) / 100;
    return { q: `What is the compound interest on ${rs(p)} at ${r}% a year for 2 years, compounded yearly?`, right: rs(ci), wrong: [rs(si), rs(Math.round((ci + si / 2) * 100) / 100), rs(Math.round(a * 100) / 100)],
      why: `After 2 years: ${rs(p)} × (1 + ${r}/100)² = ${rs(Math.round(a * 100) / 100)}. The interest is ${rs(Math.round(a * 100) / 100)} − ${rs(p)} = ${rs(ci)}. (Simple interest would be ${rs(si)}.)` };
  }, lesson: { idea: "With compound interest you also earn interest on the earlier interest.",
    points: ["Amount = P × (1 + r/100)ⁿ.", "Compound interest = Amount − P.", "In the first year it equals simple interest. After that it is more."],
    example: "₹1,000 at 10% for 2 years: 1,000 × 1.1 × 1.1 = ₹1,210, so the interest is ₹210." } },

  { subject: "Maths", topic: "Trigonometric ratios", grades: SENIOR, make: (i) => {
    const [a, b, c] = pick([[3, 4, 5], [5, 12, 13], [8, 15, 17], [7, 24, 25], [20, 21, 29]], i), kind = Math.floor(i / 5) % 2;
    return kind
      ? { q: `In a right triangle, sin A = ${a}/${c}. What is cos A?`, right: `${b}/${c}`, wrong: [`${c}/${b}`, `${a}/${b}`, `${c}/${a}`], why: `sin²A + cos²A = 1. The third side is √(${c}² − ${a}²) = ${b}, so cos A = ${b}/${c}.` }
      : { q: `In a right triangle, the side opposite angle A is ${a} and the adjacent side (not the hypotenuse) is ${b}. What is tan A?`, right: `${a}/${b}`, wrong: [`${b}/${a}`, `${a}/${c}`, `${b}/${c}`], why: `tan A = opposite ÷ adjacent = ${a}/${b}.` };
  }, lesson: { idea: "The ratios of the sides of a right triangle depend only on its angles.",
    points: ["sin A = opposite ÷ hypotenuse.", "cos A = adjacent ÷ hypotenuse.", "tan A = opposite ÷ adjacent = sin A ÷ cos A.", "sin²A + cos²A = 1."],
    example: "Sides 3, 4 and 5, with 3 opposite A: sin A = 3/5, cos A = 4/5, tan A = 3/4." } },

  { subject: "Maths", topic: "Coordinate geometry", grades: SENIOR, make: (i) => {
    const [x, y, dx, dy, d] = pick([[1, 2, 3, 4, 5], [0, 0, 6, 8, 10], [2, 1, 5, 12, 13], [-1, 3, 4, 3, 5], [3, -2, 8, 6, 10], [1, 1, 12, 5, 13], [-3, 0, 8, 15, 17], [2, 5, 9, 12, 15], [0, 4, 6, 8, 10], [5, 1, 3, 4, 5]], i);
    const pt = (a, b) => `(${a < 0 ? `−${-a}` : a}, ${b < 0 ? `−${-b}` : b})`;
    return i % 2
      ? { q: `What is the midpoint of ${pt(x, y)} and ${pt(x + 2 * dx, y + 2 * dy)}?`, right: pt(x + dx, y + dy), wrong: [pt(dx, dy), pt(x + dx + 1, y + dy), pt(2 * x + 2 * dx, 2 * y + 2 * dy)].map((p, k) => (p === pt(x + dx, y + dy) ? pt(x + dx, y + dy + 2 + k) : p)), why: "Take the average of the x values and the average of the y values." }
      : { q: `What is the distance between ${pt(x, y)} and ${pt(x + dx, y + dy)}?`, right: d, wrong: [dx + dy, d * d, d + 2, d + 1], why: `√(${dx}² + ${dy}²) = √${d * d} = ${d}.` };
  }, lesson: { idea: "Points on a graph can be measured with Pythagoras.",
    points: ["Distance = √((x₂ − x₁)² + (y₂ − y₁)²).", "Midpoint = ((x₁ + x₂)/2, (y₁ + y₂)/2).", "Slope = (y₂ − y₁) ÷ (x₂ − x₁)."],
    example: "From (1, 2) to (4, 6): the differences are 3 and 4, so the distance is √(9 + 16) = 5." } },

  { subject: "Science", topic: "Speed, distance and time", grades: SENIOR, make: (i) => {
    const [v, t] = pick([[20, 5], [15, 12], [25, 8], [10, 30], [8, 30], [12, 15], [12, 25], [5, 60], [18, 10], [15, 20]], i), s = v * t, k = i % 3;
    return k === 0 ? { q: `A bus moves at a steady ${v} m/s for ${t} s. How far does it go?`, right: `${s} m`, wrong: [`${v + t} m`, `${s * 2} m`, `${s + v} m`], why: `Distance = speed × time = ${v} × ${t} = ${s} m.` }
      : k === 1 ? { q: `A cyclist covers ${s} m in ${t} s. What is the average speed?`, right: `${v} m/s`, wrong: [`${v + 5} m/s`, `${s - t} m/s`, `${v * 2} m/s`, `${v + 3} m/s`], why: `Speed = distance ÷ time = ${s} ÷ ${t} = ${v} m/s.` }
        : { q: `How long does it take to cover ${s} m at ${v} m/s?`, right: `${t} s`, wrong: [`${t + 5} s`, `${t * 2} s`, `${s - v} s`], why: `Time = distance ÷ speed = ${s} ÷ ${v} = ${t} s.` };
  }, lesson: { idea: "Speed says how much distance is covered in each second or hour.",
    points: ["Speed = distance ÷ time.", "Distance = speed × time. Time = distance ÷ speed.", "From km/h to m/s, multiply by 5/18.", "Velocity is speed with a direction."],
    example: "72 km/h = 72 × 5/18 = 20 m/s. In 5 s that is 100 m." } },

  { subject: "Science", topic: "Ohm's law", grades: SENIOR, make: (i) => {
    const [c, r] = pick([[2, 6], [3, 4], [0.5, 20], [4, 3], [2, 110], [5, 2], [1.5, 8], [0.2, 45], [3, 15], [2.5, 4]], i), v = Math.round(c * r * 100) / 100, k = i % 3;
    return k === 0 ? { q: `A current of ${c} A flows through ${r === 8 ? "an" : "a"} ${r} Ω resistor. What is the voltage across it?`, right: `${v} V`, wrong: [`${c + r} V`, `${v * 2} V`, `${v + 5} V`], why: `V = I × R = ${c} × ${r} = ${v} V.` }
      : k === 1 ? { q: `A ${r} Ω lamp is connected to ${v} V. What current flows?`, right: `${c} A`, wrong: [`${c * 2} A`, `${v * r} A`, `${c + 1} A`], why: `I = V ÷ R = ${v} ÷ ${r} = ${c} A.` }
        : { q: `${v} V drives a current of ${c} A through a wire. What is its resistance?`, right: `${r} Ω`, wrong: [`${r + 5} Ω`, `${r * 2} Ω`, `${r + 12} Ω`], why: `R = V ÷ I = ${v} ÷ ${c} = ${r} Ω.` };
  }, lesson: { idea: "For a metal wire at a steady temperature, the current is proportional to the voltage: V = I × R.",
    points: ["V in volts, I in amperes, R in ohms.", "In series, resistances add: R = R₁ + R₂.", "In parallel, 1/R = 1/R₁ + 1/R₂, so the total is smaller than either one.", "Power P = V × I."],
    example: "A 6 Ω resistor on 12 V: I = 12 ÷ 6 = 2 A, and P = 12 × 2 = 24 W." } },

  // ── Reasoning, all classes ──────────────────────────────────────────────────
  { subject: "Reasoning", topic: "Number series", grades: [5, 12], make: (i) => {
    const kind = i % 4, a = pick([2, 3, 5, 4, 7, 1, 6, 8, 9, 10, 11, 12], i), d = pick([3, 4, 6, 5, 7, 8], i);
    const s = kind === 0 ? [0, 1, 2, 3, 4].map((n) => a + n * d) : kind === 1 ? [0, 1, 2, 3, 4].map((n) => a * 2 ** n) : kind === 2 ? [0, 1, 2, 3, 4].map((n) => (a + n) ** 2) : [0, 1, 2, 3, 4].map((n) => a + (n * (n + 1)) / 2);
    const v = s[4], why = [`${d} is added each time.`, "Each number is doubled.", `These are squares: ${a}², ${a + 1}², ${a + 2}², ${a + 3}², ${a + 4}².`, "First 1 is added, then 2, then 3, then 4."][kind];
    return { q: `Which number comes next? ${s.slice(0, 4).join(", ")}, …`, right: v, wrong: [v + 1, v - 2, v + (kind === 0 ? d : 5)], why: `${why} The next one is ${v}.` };
  }, lesson: { idea: "Every series follows a rule. Find it and the next number is easy.",
    points: ["Look at the differences first. Are they equal, or growing?", "If the numbers grow fast, look for multiplying.", "Know the squares: 1, 4, 9, 16, 25, 36, 49, 64, 81, 100.", "Check your rule on every number, not only the first two."],
    example: "3, 6, 12, 24: the differences 3, 6, 12 double, because each number is doubled. Next is 48." } },

  { subject: "Reasoning", topic: "Coding and decoding", grades: [5, 12], make: (i) => {
    const w = pick(["CAT", "BOOK", "RAIN", "DESK", "MILK", "FISH", "GAME", "LION", "TREE", "HAND"], i), k = pick([1, 2, 3, 1, 2], i), sh = (s, n) => [...s].map((c) => String.fromCharCode(((c.charCodeAt(0) - 65 + n + 26) % 26) + 65)).join("");
    const eg = pick(["PEN", "SUN", "BAG", "CUP", "TOP"], i);
    return { q: `In a code, ${eg} is written as ${sh(eg, k)}. How is ${w} written?`, right: sh(w, k), wrong: [sh(w, k + 1), sh(w, -k), [...sh(w, k)].reverse().join("")], why: `Each letter moves ${k} place${k > 1 ? "s" : ""} forward in the alphabet: ${w} becomes ${sh(w, k)}.` };
  }, lesson: { idea: "In a letter code, every letter is changed by the same rule.",
    points: ["Compare the first letters: how many places apart are they?", "Check that the rule fits all the letters.", "Then use it on the new word, one letter at a time.", "After Z comes A again."],
    example: "PEN becomes QFO: each letter moves 1 forward. So CAT becomes DBU." } },

  { subject: "Reasoning", topic: "Days and calendar", grades: [5, 12], make: (i) => {
    const d = pick([1, 3, 5, 0, 2, 6, 4], i), n = pick([10, 15, 20, 30, 45, 100, 61, 17, 25, 38], i), v = (d + n) % 7;
    return { q: `Today is ${DAYS[d]}. What day will it be after ${n} days?`, right: DAYS[v], wrong: [DAYS[(v + 1) % 7], DAYS[(v + 6) % 7], DAYS[(v + 3) % 7]], why: `${n} = 7 × ${Math.floor(n / 7)} + ${n % 7}. Whole weeks change nothing, so count ${n % 7} day${n % 7 === 1 ? "" : "s"} on from ${DAYS[d]}: ${DAYS[v]}.` };
  }, lesson: { idea: "Days repeat every 7, so only the remainder after dividing by 7 matters.",
    points: ["Divide the number of days by 7.", "Count forward by the remainder only.", "A normal year has 365 = 52 × 7 + 1 days, so the same date moves one weekday on. If a 29 February comes in between, it moves two."],
    example: "Monday + 10 days: 10 leaves remainder 3, so it is Thursday." } },

  { subject: "Reasoning", topic: "Directions", grades: [5, 12], make: (i) => {
    const back = { north: "south", south: "north", east: "west", west: "east" };
    const [a, c] = pick([[3, 8], [4, 9], [5, 13], [2, 7], [6, 15]], i), x = pick(["north", "south", "east", "west", "north"], Math.floor(i / 2)), turn = i % 2;
    if (turn) { const o = ["north", "east", "south", "west"], s = i % 4, R = pick([1, 3, 2], i); const v = (s + R) % 4;
      return { q: `Meena faces ${o[s]}. She turns ${R === 2 ? "180° (a half turn)" : `90° to her ${R === 1 ? "right" : "left"}`}. Which way does she face now?`, right: o[v], wrong: o.filter((_, k) => k !== v), why: "Clockwise the order is north, east, south, west. A right turn moves one step on, a left turn one step back, and a half turn two steps." }; }
    return { q: `Arjun walks ${c} km ${x}, then turns back and walks ${a} km ${back[x]}. How far is he from where he started?`, right: `${c - a} km`, wrong: [`${c + a} km`, `${c - a + 1} km`, `${c - a + 2} km`, `${a} km`], why: `The second walk goes the opposite way, so take it away: ${c} − ${a} = ${c - a} km.` };
  }, lesson: { idea: "Draw a small map. Most direction questions then answer themselves.",
    points: ["Clockwise: north, east, south, west.", "Facing north, your right hand points east.", "Walking back the opposite way takes away from the distance.", "The sun rises in the east."],
    example: "8 km north, then 3 km south: 8 − 3 = 5 km north of the start." } },
];

const PER_TOPIC = 10;

module.exports = TOPICS.map(({ make, ...topic }) => ({
  ...topic,
  questions: Array.from({ length: PER_TOPIC }, (_, i) => {
    const { q, right, wrong, why } = make(i);
    // Some templates offer a spare, for when two wrong options turn out the same
    const others = [...new Set(wrong.map(String))].filter((option) => option !== String(right)).slice(0, 3);
    return { text: q, right: String(right), wrong: others, why };
  }),
}));
