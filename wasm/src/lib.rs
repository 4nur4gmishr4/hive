use std::cell::UnsafeCell;

const PIXEL_BYTES: usize = 256 * 256 * 4;
struct Buffer(UnsafeCell<[u8; PIXEL_BYTES]>);
// This module executes in an isolated, single-threaded Web Worker.
unsafe impl Sync for Buffer {}
static OUTPUT: Buffer = Buffer(UnsafeCell::new([0; PIXEL_BYTES]));

#[unsafe(no_mangle)]
pub extern "C" fn output_ptr() -> *const u8 {
    OUTPUT.0.get().cast::<u8>()
}

#[unsafe(no_mangle)]
pub extern "C" fn fractal(x:u32,y:u32,w:u32,h:u32,width:u32,height:u32,max:u32,cx:f64,cy:f64,zoom:f64)->u32 {
    if w==0 || h==0 || w>256 || h>256 || width==0 || height==0 ||
       x.checked_add(w).is_none_or(|v|v>width) || y.checked_add(h).is_none_or(|v|v>height) ||
       max==0 || max>3000 || !zoom.is_finite() || zoom<=0.0 || !cx.is_finite() || !cy.is_finite() {
        return 0;
    }
    let output=unsafe { &mut *OUTPUT.0.get() };
    let scale=3.2/(width as f64*zoom);
    for row in 0..h {
        let b0=cy+((y+row) as f64-height as f64/2.0)*scale;
        for col in 0..w {
            let a0=cx+((x+col) as f64-width as f64/2.0)*scale;
            let (mut a,mut b,mut n)=(0.0,0.0,0u32);
            while a*a+b*b<=4.0 && n<max {let t=a*a-b*b+a0;b=2.0*a*b+b0;a=t;n+=1;}
            let i=((row*w+col)*4) as usize;
            if n==max {output[i..i+4].copy_from_slice(&[6,9,8,255]);}
            else {
                let t=(n as f64/max as f64).sqrt();
                output[i]=(20.0+190.0*t).round() as u8;
                output[i+1]=(32.0+215.0*t).round() as u8;
                output[i+2]=(22.0+108.0*t).round() as u8;
                output[i+3]=255;
            }
        }
    }
    w*h*4
}
fn mix(mut x:u32)->u32 {x=(x^(x>>16)).wrapping_mul(0x45d9f3b);x=(x^(x>>16)).wrapping_mul(0x45d9f3b);x^(x>>16)}
#[unsafe(no_mangle)]
pub extern "C" fn monte_carlo(start:u32,count:u32,seed:u32)->u32 {
    if count==0 || count>1_000_000 || start.checked_add(count).is_none_or(|v|v>100_000_000){return 0;}
    let mut inside=0;
    for i in start..start+count {
        let base=i.wrapping_mul(2).wrapping_add(seed);
        let x=mix(base) as f64/4294967296.0;
        let y=mix(base.wrapping_add(1)) as f64/4294967296.0;
        if x*x+y*y<=1.0 {inside+=1;}
    }
    inside
}
#[cfg(test)]
mod tests {
 use super::*;
 #[test] fn bounds(){assert_eq!(fractal(0,0,257,1,300,300,20,0.0,0.0,1.0),0);assert_eq!(monte_carlo(0,1_000_001,0),0);}
 #[test] fn deterministic(){assert_eq!(monte_carlo(0,1000,42),monte_carlo(0,1000,42));}
}
