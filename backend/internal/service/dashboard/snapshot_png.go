package serviceDashboard

import (
	"bytes"
	"cmp"
	"github.com/dbo-studio/dbo/internal/app/dto"
	"golang.org/x/image/font"
	"golang.org/x/image/font/gofont/goregular"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"
	"golang.org/x/image/vector"
	"golang.org/x/text/collate"
	"golang.org/x/text/language"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math"
	"slices"
	"strconv"
	"strings"
	"sync"
)

// Keep the scheduled renderer aligned with chartRows, toPlotRows and MAX_CHART_POINTS.
// The chart works on a copy: sort and limit must not change CSV or webhook rows.
const snapshotPoints = 500
const snapshotWidth = 1000

type snapshotRow = map[string]any

type snapshot struct {
	spec         dto.QuestionChart
	rows         []snapshotRow
	img          *image.RGBA
	small, large font.Face
}

var snapshotFont = sync.OnceValues(func() (*opentype.Font, error) { return opentype.Parse(goregular.TTF) })

func snapshotRows(rows []snapshotRow, s dto.QuestionChart) []snapshotRow {
	rows = slices.Clone(rows)

	if s.Sort == "x" && s.X != "" {
		less := collate.New(language.English, collate.Numeric)

		slices.SortStableFunc(rows, func(l, r snapshotRow) int { return less.CompareString(cellText(l[s.X]), cellText(r[s.X])) })
	} else if s.Sort == "y-asc" || s.Sort == "y-desc" {
		slices.SortStableFunc(rows, func(l, r snapshotRow) int {
			a, b := measure(l[s.Y[0]]), measure(r[s.Y[0]])
			if s.Sort == "y-desc" {
				return cmp.Compare(b, a)
			}

			return cmp.Compare(a, b)
		})
	}

	if s.Limit > 0 {
		rows = rows[:min(s.Limit, len(rows))]
	}

	if s.Type == "funnel" && (s.Sort == "" || s.Sort == "none") {
		slices.SortStableFunc(rows, func(l, r snapshotRow) int { return cmp.Compare(measure(r[s.Y[0]]), measure(l[s.Y[0]])) })
	}

	return rows
}

func measure(v any) float64 { n, _ := asNumber(v); return n }
func asNumber(v any) (float64, bool) {
	n, err := strconv.ParseFloat(strings.TrimSpace(cellText(v)), 64)
	if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
		return 0, false
	}

	return n, true
}

func (p *snapshot) number(n float64) string {
	digits := 2
	if p.spec.Decimals != nil {
		digits = min(12, max(0, *p.spec.Decimals))
	}

	if p.spec.Format == "percent" {
		n *= 100
	}

	v := strconv.FormatFloat(n, 'f', digits, 64)
	if p.spec.Decimals == nil && strings.Contains(v, ".") {
		v = strings.TrimRight(strings.TrimRight(v, "0"), ".")
	}

	switch p.spec.Format {
	case "percent":
		return v + "%"
	case "currency":
		return cmp.Or(strings.ToUpper(p.spec.Currency), "USD") + " " + v
	default:
		return v
	}
}

func chartPNG(card dto.PublicCardResponse) []byte {
	spec := card.Chart
	if card.Result == nil || spec.Type == "table" || len(card.Result.Rows) == 0 || len(spec.Y) == 0 {
		return nil
	}

	rows := snapshotRows(card.Result.Rows, spec)
	p := snapshot{spec: spec, rows: rows}

	face, err := snapshotFont()
	if err != nil {
		return nil
	}

	small, err := opentype.NewFace(face, &opentype.FaceOptions{Size: 15, DPI: 72})
	if err != nil {
		return nil
	}
	defer small.Close()

	large, err := opentype.NewFace(face, &opentype.FaceOptions{Size: 32, DPI: 72})
	if err != nil {
		return nil
	}
	defer large.Close()

	p.small, p.large = small, large
	width, height := snapshotWidth, 540

	var grid snapshotMatrix

	switch spec.Type {
	case "number":
		height = 180
	case "heatmap", "pivot":
		grid = p.grouped()
		// Bound the decoded attachment to four megapixels, irrespective of group cardinality.
		width = min(4096, max(snapshotWidth, matrixLabels+matrixCell*len(grid.columns)))
		height = min(4096, 4000000/width, matrixHeader+matrixCellHeight*len(grid.rows)+36)
	default:
		height += 24 * ((len(spec.Y) - 1) / 5)
	}

	p.img = image.NewRGBA(image.Rect(0, 0, width, height))
	p.rect(0, 0, width, height, 0xffffff)
	p.text(24, 37, width-48, card.Name, 0x17253e, true)

	switch spec.Type {
	case "heatmap", "pivot":
		p.matrix(grid)
	case "number", "trend", "gauge":
		p.metric()
	case "pie", "funnel":
		p.parts()
	default:
		p.plot()
	}

	var buf bytes.Buffer
	if err := png.Encode(&buf, p.img); err != nil {
		return nil
	}

	return buf.Bytes()
}

func palette(i int) uint32 {
	colors := [...]uint32{0x2563eb, 0x0d9488, 0xe98219, 0x8b5cf6, 0xde4860, 0x3187ad, 0x65a30d, 0xc04eac}
	return colors[i%len(colors)]
}

func ink(c uint32) *image.Uniform {
	return image.NewUniform(color.RGBA{uint8(c >> 16), uint8(c >> 8), uint8(c), 255})
}

func (p *snapshot) rect(x, y, w, h int, c uint32) {
	draw.Draw(p.img, image.Rect(x, y, x+w, y+h), ink(c), image.Point{}, draw.Src)
}

func (p *snapshot) text(x, y, width int, value string, c uint32, large bool) {
	face := p.small
	if large {
		face = p.large
	}

	r := []rune(value)
	if len(r) > width {
		r = r[:width]
	}

	if font.MeasureString(face, string(r)).Ceil() > width {
		for len(r) > 0 && font.MeasureString(face, string(r)+"...").Ceil() > width {
			r = r[:len(r)-1]
		}

		r = append(r, '.', '.', '.')
	}

	d := font.Drawer{Dst: p.img, Src: ink(c), Face: face, Dot: fixed.P(x, y)}
	d.DrawString(string(r))
}

// Rasterize only the shape's bounding box. A scatter plot may contain hundreds of small bubbles.
func (p *snapshot) shape(c uint32, points ...image.Point) {
	bounds := image.Rectangle{Min: points[0], Max: points[0]}
	for _, pt := range points {
		bounds.Min.X = min(bounds.Min.X, pt.X)
		bounds.Min.Y = min(bounds.Min.Y, pt.Y)
		bounds.Max.X = max(bounds.Max.X, pt.X+1)
		bounds.Max.Y = max(bounds.Max.Y, pt.Y+1)
	}

	bounds = bounds.Intersect(p.img.Bounds())
	if bounds.Empty() {
		return
	}

	raster := vector.NewRasterizer(bounds.Dx(), bounds.Dy())
	for i, pt := range points {
		v := pt.Sub(bounds.Min)
		if i == 0 {
			raster.MoveTo(float32(v.X), float32(v.Y))
		} else {
			raster.LineTo(float32(v.X), float32(v.Y))
		}
	}

	raster.ClosePath()
	raster.Draw(p.img, bounds, ink(c), image.Point{})
}

func (p *snapshot) line(a, b image.Point, c uint32) {
	angle := math.Atan2(float64(b.Y-a.Y), float64(b.X-a.X))
	delta := image.Pt(int(math.Round(-1.5*math.Sin(angle))), int(math.Round(1.5*math.Cos(angle))))
	p.shape(c, a.Add(delta), a.Sub(delta), b.Sub(delta), b.Add(delta))
}

func (p *snapshot) arc(x, y, r, inner int, start, end float64, c uint32) {
	steps := max(3, int(math.Ceil((end-start)*float64(r)/3)))
	path := make([]image.Point, 0, 2*(steps+1))

	point := func(i, radius int) image.Point {
		a := start + (end-start)*float64(i)/float64(steps)
		return image.Pt(x+int(math.Round(float64(radius)*math.Cos(a))), y+int(math.Round(float64(radius)*math.Sin(a))))
	}
	for i := 0; i <= steps; i++ {
		path = append(path, point(i, r))
	}

	for i := steps; i >= 0; i-- {
		path = append(path, point(i, inner))
	}

	p.shape(c, path...)
}

func (p *snapshot) category(i int) string {
	if p.spec.X == "" {
		return strconv.Itoa(i + 1)
	}

	return cellText(p.rows[i][p.spec.X])
}

func (p *snapshot) cutNote() {
	if len(p.rows) > snapshotPoints {
		p.text(735, p.img.Rect.Dy()-14, 245, "First 500 points shown", 0x53657c, false)
	}
}
