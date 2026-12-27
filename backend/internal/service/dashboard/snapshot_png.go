package serviceDashboard

import (
	"bytes"
	"fmt"
	"github.com/dbo-studio/dbo/internal/app/dto"
	"golang.org/x/image/font"
	"golang.org/x/image/font/basicfont"
	"golang.org/x/image/math/fixed"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math"
	"strconv"
)

// Render a bounded, labeled comparison for each chart without running a browser or any viewer code.
// The CSV remains the complete result. The preview shows up to twelve categories and three measures.
func chartPNG(card dto.PublicCardResponse) []byte {
	if card.Result == nil || card.Chart.Type == "table" || len(card.Result.Rows) == 0 || len(card.Chart.Y) == 0 {
		return nil
	}

	const width = 680

	rows := card.Result.Rows[:min(12, len(card.Result.Rows))]
	series := card.Chart.Y[:min(3, len(card.Chart.Y))]
	height := 70 + len(rows)*len(series)*23
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	fill := func(r image.Rectangle, c color.Color) {
		draw.Draw(img, r, image.NewUniform(c), image.Point{}, draw.Src)
	}
	fill(img.Bounds(), color.White)

	label := func(x, y int, name string, limit int) {
		runes := []rune(name)
		if len(runes) > limit {
			runes = append(runes[:limit-3], '.', '.', '.')
		}

		d := font.Drawer{Dst: img, Src: image.Black, Face: basicfont.Face7x13, Dot: fixed.P(x, y)}
		d.DrawString(string(runes))
	}
	label(16, 23, card.Name, 90)

	palette := []color.RGBA{{24, 125, 126, 255}, {75, 106, 192, 255}, {199, 102, 55, 255}}

	type point struct {
		title  string
		value  float64
		series int
	}

	var points []point

	low, high := 0.0, 0.0

	for i, row := range rows {
		category := strconv.Itoa(i + 1)
		if card.Chart.X != "" {
			category = cellText(row[card.Chart.X])
		}

		for j, key := range series {
			value, err := strconv.ParseFloat(fmt.Sprint(row[key]), 64)
			if err != nil || math.IsNaN(value) || math.IsInf(value, 0) {
				continue
			}

			low, high = math.Min(low, value), math.Max(high, value)
			points = append(points, point{category + " / " + key, value, j})
		}
	}

	if len(points) == 0 {
		return nil
	}

	scale := math.Max(math.Abs(low), math.Abs(high))
	if scale == 0 {
		scale = 1
	}

	x := func(v float64) int { return 210 + int(340*(v/scale-low/scale)/(high/scale-low/scale)) }
	if high == low {
		x = func(float64) int { return 210 }
	}

	zero := x(0)
	fill(image.Rect(zero, 35, zero+1, height-15), color.Gray{Y: 160})

	for i, p := range points {
		y := 40 + 23*i
		label(16, y+12, p.title, 26)
		end := x(p.value)
		fill(image.Rect(min(zero, end), y, max(zero, end)+1, y+14), palette[p.series])
		label(565, y+12, strconv.FormatFloat(p.value, 'g', 6, 64), 15)
	}

	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return nil
	}

	return buf.Bytes()
}
