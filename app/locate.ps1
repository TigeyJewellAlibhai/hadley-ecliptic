# Prints this computer's location as one line of JSON, from the Windows location service.
$ErrorActionPreference = 'Stop'
function Out-Result($r) { [Console]::Out.WriteLine(($r | ConvertTo-Json -Compress)); exit }

# Current Windows interface
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Devices.Geolocation.Geolocator, Windows.Devices.Geolocation, ContentType = WindowsRuntime]
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  function Wait-Result($operation, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    if (-not $task.Wait(40000)) { throw 'timed out' }
    $task.Result
  }
  $access = Wait-Result ([Windows.Devices.Geolocation.Geolocator]::RequestAccessAsync()) ([Windows.Devices.Geolocation.GeolocationAccessStatus])
  if ("$access" -eq 'Denied') { Out-Result @{ denied = $true } }
  $locator = New-Object Windows.Devices.Geolocation.Geolocator
  $c = (Wait-Result ($locator.GetGeopositionAsync()) ([Windows.Devices.Geolocation.Geoposition])).Coordinate
  $p = $c.Point.Position
  Out-Result @{ lat = [double]$p.Latitude; lon = [double]$p.Longitude; accuracy = [double]$c.Accuracy }
} catch { }

# Older interface to the same service
try {
  Add-Type -AssemblyName System.Device
  $w = New-Object System.Device.Location.GeoCoordinateWatcher
  $w.Start()
  for ($i = 0; $i -lt 100; $i++) {
    if ("$($w.Permission)" -eq 'Denied') { Out-Result @{ denied = $true } }
    if ("$($w.Status)" -eq 'Ready' -and -not $w.Position.Location.IsUnknown) {
      $l = $w.Position.Location
      Out-Result @{ lat = $l.Latitude; lon = $l.Longitude; accuracy = $l.HorizontalAccuracy }
    }
    Start-Sleep -Milliseconds 200
  }
  Out-Result @{ error = 'no position' }
} catch { Out-Result @{ error = "$_" } }
