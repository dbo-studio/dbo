package serviceDashboard

import (
	_ "embed"
	"image"
	"strings"
	"sync"
	"unicode"

	"golang.org/x/image/font"
	"golang.org/x/image/font/gofont/goregular"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"
	"golang.org/x/text/unicode/bidi"
)

// vazirmatnTTF is the regular weight of frontend/public/fonts/vazirmatn (SIL OFL 1.1).
//
//go:embed fonts/vazirmatn.ttf
var vazirmatnTTF []byte

var (
	snapshotFont       = sync.OnceValues(func() (*opentype.Font, error) { return opentype.Parse(goregular.TTF) })
	snapshotArabicFont = sync.OnceValues(func() (*opentype.Font, error) { return opentype.Parse(vazirmatnTTF) })
)

// snapshotFace draws Arabic-script characters in Vazirmatn and everything else in Go Regular; neither has both.
type snapshotFace struct {
	font.Face
	arabic font.Face
}

func newSnapshotFace(size float64) (font.Face, error) {
	latin, err := snapshotFont()
	if err != nil {
		return nil, err
	}

	arabic, err := snapshotArabicFont()
	if err != nil {
		return nil, err
	}

	options := &opentype.FaceOptions{Size: size, DPI: 72}

	latinFace, err := opentype.NewFace(latin, options)
	if err != nil {
		return nil, err
	}

	arabicFace, err := opentype.NewFace(arabic, options)

	return snapshotFace{Face: latinFace, arabic: arabicFace}, err
}

func (f snapshotFace) pick(r rune) font.Face {
	// The Arabic block, and the joined shapes of its letters.
	if (r >= 0x0600 && r <= 0x06FF) || (r >= 0xFB50 && r <= 0xFEFF) {
		return f.arabic
	}

	return f.Face
}

func (f snapshotFace) Glyph(dot fixed.Point26_6, r rune) (image.Rectangle, image.Image, image.Point, fixed.Int26_6, bool) {
	return f.pick(r).Glyph(dot, r)
}

func (f snapshotFace) GlyphBounds(r rune) (fixed.Rectangle26_6, fixed.Int26_6, bool) {
	return f.pick(r).GlyphBounds(r)
}

func (f snapshotFace) GlyphAdvance(r rune) (fixed.Int26_6, bool) { return f.pick(r).GlyphAdvance(r) }

func (f snapshotFace) Kern(left, right rune) fixed.Int26_6 {
	if f.pick(left) != f.pick(right) {
		return 0
	}

	return f.pick(left).Kern(left, right)
}

// arabicForms gives each letter's first joined shape in Unicode. Shapes follow in the order alone, end, start,
// middle; letters that never join the next one have only the first two.
var arabicForms = map[rune]struct {
	first rune
	joins bool
}{
	'آ': {0xFE81, false}, 'أ': {0xFE83, false}, 'ؤ': {0xFE85, false}, 'إ': {0xFE87, false}, 'ئ': {0xFE89, true},
	'ا': {0xFE8D, false}, 'ب': {0xFE8F, true}, 'ة': {0xFE93, false}, 'ت': {0xFE95, true}, 'ث': {0xFE99, true},
	'ج': {0xFE9D, true}, 'ح': {0xFEA1, true}, 'خ': {0xFEA5, true}, 'د': {0xFEA9, false}, 'ذ': {0xFEAB, false},
	'ر': {0xFEAD, false}, 'ز': {0xFEAF, false}, 'س': {0xFEB1, true}, 'ش': {0xFEB5, true}, 'ص': {0xFEB9, true},
	'ض': {0xFEBD, true}, 'ط': {0xFEC1, true}, 'ظ': {0xFEC5, true}, 'ع': {0xFEC9, true}, 'غ': {0xFECD, true},
	'ف': {0xFED1, true}, 'ق': {0xFED5, true}, 'ك': {0xFED9, true}, 'ل': {0xFEDD, true}, 'م': {0xFEE1, true},
	'ن': {0xFEE5, true}, 'ه': {0xFEE9, true}, 'و': {0xFEED, false}, 'ى': {0xFEEF, false}, 'ي': {0xFEF1, true},
	'پ': {0xFB56, true}, 'چ': {0xFB7A, true}, 'ژ': {0xFB8A, false}, 'ک': {0xFB8E, true}, 'گ': {0xFB92, true},
	'ی': {0xFBFC, true},
}

// lamAlef is the single glyph a lam and the alef after it are written as.
var lamAlef = map[rune]rune{'آ': 0xFEF5, 'أ': 0xFEF7, 'إ': 0xFEF9, 'ا': 0xFEFB}

func hasArabic(text string) bool {
	return strings.ContainsFunc(text, func(r rune) bool { return unicode.Is(unicode.Arabic, r) })
}

// visualText turns Arabic-script text into what the plain glyph drawer needs: joined shapes, left to right.
// shortcut: Persian and Arabic letters only, no vowel marks, and a number between two Arabic words inside an
// English text keeps reading order; use a shaping library if other scripts are needed.
func visualText(text string) string {
	if !hasArabic(text) {
		return text
	}

	var paragraph bidi.Paragraph
	if _, err := paragraph.SetString(joinArabic(text)); err != nil {
		return text
	}

	order, err := paragraph.Order()
	if err != nil {
		return text
	}

	// The first letter sets the reading direction; digits and spaces before it do not.
	first := strings.IndexFunc(text, unicode.IsLetter)
	rightToLeft := first >= 0 && hasArabic(string([]rune(text[first:])[0]))

	var out strings.Builder

	for i := range order.NumRuns() {
		// The library lists runs in reading order, so a right-to-left text is laid out from the last one.
		if rightToLeft {
			i = order.NumRuns() - 1 - i
		}

		run := order.Run(i)
		if run.Direction() == bidi.RightToLeft {
			out.WriteString(bidi.ReverseString(run.String()))
		} else {
			out.WriteString(run.String())
		}
	}

	return out.String()
}

func joinArabic(text string) string {
	letters := []rune(strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Mn, r) {
			return -1
		}

		return r
	}, text))

	out := make([]rune, 0, len(letters))
	joined := false // the letter before this one reaches out to it

	for i := 0; i < len(letters); i++ {
		letter := letters[i]

		form, known := arabicForms[letter]
		if !known {
			joined = letter == 'ـ'
			// The zero-width (non-)joiners only steer the joining; they have no glyph.
			if letter != '\u200c' && letter != '\u200d' {
				out = append(out, letter)
			}

			continue
		}

		next := rune(0)
		if i+1 < len(letters) {
			next = letters[i+1]
		}

		if alef := lamAlef[next]; letter == 'ل' && alef != 0 {
			form.first, form.joins = alef, false
			i++
		}

		_, reaches := arabicForms[next]
		reaches = form.joins && (reaches || next == 'ـ')

		if joined {
			form.first++
		}

		if reaches {
			form.first += 2
		}

		out = append(out, form.first)
		joined = reaches
	}

	return string(out)
}
