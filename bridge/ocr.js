// Private Vision worker. Input and output use standard streams only.
ObjC.import("Foundation");
ObjC.import("ImageIO");
ObjC.import("Vision");

function run() {
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  if (!data.length || data.length > 750000) throw Error("size");
  const source = $.CGImageSourceCreateWithData(data, null);
  if (Number($.CGImageSourceGetCount(source)) !== 1 ||
      Number($.CFStringCompare($.CGImageSourceGetType(source), $("public.jpeg"), 0)) !== 0) throw Error("type");
  // Ask ImageIO for its own dimensions before allocating a pixel buffer.
  const props = ObjC.castRefToObject($.CGImageSourceCopyPropertiesAtIndex(source, 0, null));
  const width = Number(ObjC.unwrap(props.objectForKey("PixelWidth")));
  const height = Number(ObjC.unwrap(props.objectForKey("PixelHeight")));
  if (!(width > 0 && height > 0 && width <= 4096 && height <= 4096 &&
        width * height <= 8000000)) throw Error("dimensions");

  const request = $.VNRecognizeTextRequest.alloc.init;
  request.recognitionLevel = $.VNRequestTextRecognitionLevelAccurate;
  request.recognitionLanguages = ["zh-Hans", "en-US"];
  request.usesLanguageCorrection = false;
  const handler = $.VNImageRequestHandler.alloc.initWithDataOptions(data, $({}));
  if (!handler.performRequestsError($([request]), null)) throw Error("vision");
  const lines = [];
  for (let i = 0; i < request.results.count; i++) {
    const candidates = request.results.objectAtIndex(i).topCandidates(1);
    if (candidates.count) lines.push(ObjC.unwrap(candidates.objectAtIndex(0).string).trim());
  }
  return JSON.stringify(lines.filter(Boolean).join("\n").slice(0, 20000));
}
