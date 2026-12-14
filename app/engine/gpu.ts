// AssemblyScript uses the file name as the WebAssembly import module.
export declare function target(kind: i32, size: i32, layer: i32): void;
export declare function program(depthOnly: bool): void;
export declare function matrix(name: string, data: usize): void;
export declare function vectors(name: string, data: usize, count: i32): void;
export declare function bind(unit: i32, texture: i32): void;
export declare function state(side: i32, inverted: bool, write: bool, blend: bool, slope: f32, bias: f32): void;
export declare function draw(geometry: i32, mode: i32, start: i32, count: i32): void;
