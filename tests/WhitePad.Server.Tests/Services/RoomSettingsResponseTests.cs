using Microsoft.Extensions.Configuration;
using WhitePad.Server.Services;
using Xunit;

namespace WhitePad.Server.Tests.Services;

public class RoomSettingsResponseTests
{
    private static IConfiguration Config(params (string Key, string? Value)[] values) =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(values.Select(v => new KeyValuePair<string, string?>(v.Key, v.Value)))
            .Build();

    [Fact]
    public void Defaults_NoStaffCode_SchoolDataOff()
    {
        var settings = RoomSettingsResponse.From(Config());

        Assert.False(settings.StaffCodeRequired);
        Assert.False(settings.SchoolData);
    }

    [Fact]
    public void StaffCodeSet_SaysOnlyThatOneIsNeeded()
    {
        var settings = RoomSettingsResponse.From(Config(("Room:StaffCode", "Blue-Kite-42")));

        Assert.True(settings.StaffCodeRequired);
        Assert.DoesNotContain("Blue-Kite-42", settings.ToString());
    }

    [Fact]
    public void SchoolData_SwitchedOnBySetting()
    {
        Assert.True(RoomSettingsResponse.From(Config(("SchoolData:Enabled", "true"))).SchoolData);
        Assert.False(RoomSettingsResponse.From(Config(("SchoolData:Enabled", "false"))).SchoolData);
    }
}
