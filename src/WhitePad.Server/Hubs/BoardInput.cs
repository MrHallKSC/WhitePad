using WhitePad.Server.Models;

namespace WhitePad.Server.Hubs;

internal static class BoardInput
{
    internal static bool ValidId(string? id) => id is { Length: > 0 and <= 160 }
        && id is not ("constructor" or "prototype" or "__proto__" or "toString" or "valueOf")
        && id.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.');

    public static bool Valid(StrokeBatch? batch) => batch != null && ValidId(batch.StrokeId)
        && batch.Points is { Count: <= 256 } && batch.Points.All(ValidPoint)
        && (batch.Points.Count == 0 || batch.LineWidth != 0)
        && ValidStyle(batch.Color, batch.LineWidth, batch.BackgroundType, batch.PaperColor);

    public static bool Valid(Shape? shape) => shape != null && ValidId(shape.ShapeId)
        && shape.Type is "line" or "rectangle" or "circle" or "arrow" or "axesL" or "axesCross"
        && shape.Points is { Count: 2 } && shape.Points.All(ValidPoint) && shape.LineWidth > 0
        && ValidStyle(shape.Color, shape.LineWidth, shape.BackgroundType, shape.PaperColor);

    private static bool ValidStyle(string? color, double width, string? background, string? paper) =>
        (color == "__WHITEPAD_ERASER__" || color is { Length: 7 } && color[0] == '#' && color.AsSpan(1).IndexOfAnyExcept("0123456789abcdefABCDEF") < 0)
        && width is >= -100 and <= 100
        && background is "none" or "lined" or "squares" or "dotted"
        && paper is "white" or "buff" or "yellow" or "blue" or "green" or "pink" or "lilac" or "grey";

    // Pointer capture can take the pen beyond the edge. Clip those samples.
    private static bool ValidPoint(StrokePoint? point)
    {
        if (point == null || !double.IsFinite(point.X) || !double.IsFinite(point.Y)
            || point.Pressure is not (>= 0 and <= 1)) return false;
        point.X = Math.Clamp(point.X, 0, 1);
        point.Y = Math.Clamp(point.Y, 0, 1);
        return true;
    }
}
